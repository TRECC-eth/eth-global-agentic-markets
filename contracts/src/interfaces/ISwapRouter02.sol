// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// Uniswap v3 SwapRouter02 (the router deployed on Sepolia): exactInputSingle has no deadline field
interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}
