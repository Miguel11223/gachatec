// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title GachaCoin - Moneda ERC-20 de GachaTEC (basada en GojiCoin)
/// @notice Los jugadores compran GCH con ETH y los gastan/queman en GachaMachine.
///         El ETH recaudado se envia a la tesoreria (MultiSignWallet).
contract GachaCoin is ERC20, ERC20Burnable, Ownable, ReentrancyGuard {
    uint256 public rate = 10000; // 1 ETH = 10,000 GCH (0.001 ETH = 10 GCH)
    address public treasury;

    event TokensPurchased(address indexed buyer, uint256 ethPaid, uint256 tokens);
    event RateChanged(uint256 newRate);
    event TreasuryChanged(address indexed treasury);
    event SentToTreasury(address indexed treasury, uint256 amount);

    constructor(address _treasury, uint256 initialSupply)
        ERC20("GachaCoin", "GCH")
        Ownable(msg.sender)
    {
        require(_treasury != address(0), "Tesoreria invalida");
        treasury = _treasury;
        if (initialSupply > 0) {
            _mint(msg.sender, initialSupply * 10 ** decimals());
        }
    }

    function tokensForEth(uint256 weiAmount) public view returns (uint256) {
        return weiAmount * rate;
    }

    function buyTokens() public payable nonReentrant {
        require(msg.value > 0, "Envia ETH para comprar GCH");
        uint256 amount = tokensForEth(msg.value);
        _mint(msg.sender, amount);
        emit TokensPurchased(msg.sender, msg.value, amount);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        require(to != address(0), "Direccion invalida");
        require(amount > 0, "Monto debe ser > 0");
        _mint(to, amount);
    }

    function setRate(uint256 newRate) external onlyOwner {
        require(newRate > 0, "Tasa debe ser > 0");
        rate = newRate;
        emit RateChanged(newRate);
    }

    function setTreasury(address _treasury) external onlyOwner {
        require(_treasury != address(0), "Tesoreria invalida");
        treasury = _treasury;
        emit TreasuryChanged(_treasury);
    }

    function withdrawToTreasury() external onlyOwner nonReentrant {
        uint256 amount = address(this).balance;
        require(amount > 0, "Sin ETH para retirar");
        (bool ok, ) = payable(treasury).call{value: amount}("");
        require(ok, "Fallo el envio a tesoreria");
        emit SentToTreasury(treasury, amount);
    }

    receive() external payable {
        buyTokens();
    }
}