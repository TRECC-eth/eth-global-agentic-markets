// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "./interfaces/IERC20.sol";
import {ISwapRouter02} from "./interfaces/ISwapRouter02.sol";
import {IChainlinkFeed} from "./interfaces/IChainlinkFeed.sol";

/**
 * @title TRECCSwapAdapter
 * @notice The only way a TRECC agent account swaps on Uniswap.
 *
 * An agent account (a Safe) may call `swap` and nothing else here. Every swap:
 *  - must be an approved token pair, with the Uniswap v3 pool fee set by TRECC
 *  - must be within the size limit for the token being sold
 *  - must ask for at least a fair price: the minimum output is checked against Chainlink prices
 *  - always pays the output back to the account that sold, never anywhere else
 *
 * The adapter holds no funds between swaps: it pulls the tokens in, swaps on Uniswap v3 (SwapRouter02)
 * with the account as recipient, and keeps nothing.
 */
contract TRECCSwapAdapter {
    struct Pair {
        bool allowed;
        uint24 fee; // Uniswap v3 pool fee tier, e.g. 3000 = 0.3%
    }

    ISwapRouter02 public immutable router;
    address public owner;

    /// tokenIn => tokenOut => pair settings
    mapping(address => mapping(address => Pair)) public pairs;
    /// token => Chainlink USD price feed
    mapping(address => IChainlinkFeed) public priceFeeds;
    /// token => most of it one swap may sell (in the token's own units)
    mapping(address => uint256) public maxAmountIn;

    /// The minimum output may be at most this far below the oracle price (200 = 2%)
    uint16 public maxSlippageBps = 200;
    /// An oracle price older than this is not trusted
    uint32 public maxPriceAge = 26 hours;

    uint16 private constant MAX_SLIPPAGE_LIMIT_BPS = 1000; // owner can never allow more than 10%

    event Swapped(address indexed account, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut);
    event PairSet(address indexed tokenIn, address indexed tokenOut, bool allowed, uint24 fee);
    event PriceFeedSet(address indexed token, address feed);
    event MaxAmountInSet(address indexed token, uint256 amount);
    event LimitsSet(uint16 maxSlippageBps, uint32 maxPriceAge);
    event OwnerChanged(address indexed owner);

    error NotOwner();
    error PairNotAllowed(address tokenIn, address tokenOut);
    error ZeroAmount();
    error OverSizeLimit(uint256 amountIn, uint256 limit);
    error NoPriceFeed(address token);
    error StalePrice(address token, uint256 updatedAt);
    error BadPrice(address token);
    error BelowFairPrice(uint256 minAmountOut, uint256 fairMinimum);
    error TransferFailed();
    error SlippageLimitTooHigh();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(ISwapRouter02 _router, address _owner) {
        router = _router;
        owner = _owner;
        emit OwnerChanged(_owner);
    }

    // ------------------------------------------------------------------ Swap

    /**
     * @notice Sells `amountIn` of `tokenIn` for at least `minAmountOut` of `tokenOut`, paid to the caller.
     * @dev The caller must have approved this adapter for `amountIn` of `tokenIn`.
     */
    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut) external returns (uint256 amountOut) {
        Pair memory pair = pairs[tokenIn][tokenOut];
        if (!pair.allowed) revert PairNotAllowed(tokenIn, tokenOut);
        if (amountIn == 0) revert ZeroAmount();
        uint256 limit = maxAmountIn[tokenIn];
        if (amountIn > limit) revert OverSizeLimit(amountIn, limit);

        uint256 fairMinimum = fairMinimumOut(tokenIn, tokenOut, amountIn);
        if (minAmountOut < fairMinimum) revert BelowFairPrice(minAmountOut, fairMinimum);

        _transferFrom(tokenIn, msg.sender, address(this), amountIn);
        _approve(tokenIn, address(router), amountIn);

        amountOut = router.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: pair.fee,
                recipient: msg.sender, // the output always goes back to the account that sold
                amountIn: amountIn,
                amountOutMinimum: minAmountOut,
                sqrtPriceLimitX96: 0
            })
        );

        emit Swapped(msg.sender, tokenIn, tokenOut, amountIn, amountOut);
    }

    /**
     * @notice The least output a swap may ask for: the oracle value of `amountIn` in `tokenOut`, less the slippage allowance.
     */
    function fairMinimumOut(address tokenIn, address tokenOut, uint256 amountIn) public view returns (uint256) {
        (uint256 priceIn, uint8 feedDecimalsIn) = _price(tokenIn);
        (uint256 priceOut, uint8 feedDecimalsOut) = _price(tokenOut);
        uint8 decimalsIn = IERC20(tokenIn).decimals();
        uint8 decimalsOut = IERC20(tokenOut).decimals();

        // value in USD (scaled) = amountIn * priceIn / 10^feedDecimalsIn / 10^decimalsIn
        // expectedOut = value * 10^decimalsOut * 10^feedDecimalsOut / priceOut
        uint256 expectedOut = (amountIn * priceIn * (10 ** decimalsOut) * (10 ** feedDecimalsOut))
            / (priceOut * (10 ** decimalsIn) * (10 ** feedDecimalsIn));
        return (expectedOut * (10_000 - maxSlippageBps)) / 10_000;
    }

    // ------------------------------------------------------------------ Settings (TRECC)

    function setPair(address tokenIn, address tokenOut, bool allowed, uint24 fee) external onlyOwner {
        pairs[tokenIn][tokenOut] = Pair(allowed, fee);
        emit PairSet(tokenIn, tokenOut, allowed, fee);
    }

    function setPriceFeed(address token, IChainlinkFeed feed) external onlyOwner {
        priceFeeds[token] = feed;
        emit PriceFeedSet(token, address(feed));
    }

    function setMaxAmountIn(address token, uint256 amount) external onlyOwner {
        maxAmountIn[token] = amount;
        emit MaxAmountInSet(token, amount);
    }

    function setLimits(uint16 _maxSlippageBps, uint32 _maxPriceAge) external onlyOwner {
        if (_maxSlippageBps > MAX_SLIPPAGE_LIMIT_BPS) revert SlippageLimitTooHigh();
        maxSlippageBps = _maxSlippageBps;
        maxPriceAge = _maxPriceAge;
        emit LimitsSet(_maxSlippageBps, _maxPriceAge);
    }

    function setOwner(address _owner) external onlyOwner {
        owner = _owner;
        emit OwnerChanged(_owner);
    }

    // ------------------------------------------------------------------ Internals

    function _price(address token) private view returns (uint256 price, uint8 feedDecimals) {
        IChainlinkFeed feed = priceFeeds[token];
        if (address(feed) == address(0)) revert NoPriceFeed(token);
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        if (answer <= 0) revert BadPrice(token);
        if (block.timestamp - updatedAt > maxPriceAge) revert StalePrice(token, updatedAt);
        return (uint256(answer), feed.decimals());
    }

    function _transferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _approve(address token, address spender, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(abi.encodeCall(IERC20.approve, (spender, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
