// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title GachaItemNFT - Coleccionables ERC-721 obtenidos en GachaTEC
/// @notice Solo GachaMachine (minter) puede crear items. Los jugadores son duenos reales y pueden transferirlos.
contract GachaItemNFT is ERC721, ERC721Enumerable, ERC721URIStorage, Ownable {
    address public minter;
    uint256 public nextTokenId = 1;

    struct ItemData {
        uint256 bannerId;
        uint8 rarity;     // 0 = Comun, 1 = Raro, 2 = Epico, 3 = Legendario
        string name;
        uint256 mintedAt;
    }

    mapping(uint256 => ItemData) public itemData;

    event MinterChanged(address indexed minter);
    event ItemMinted(uint256 indexed tokenId, uint256 indexed bannerId, address indexed to, uint8 rarity, string name);

    modifier onlyMinter() {
        require(msg.sender == minter, "Solo la maquina gacha");
        _;
    }

    constructor() ERC721("GachaTEC Items", "GITEM") Ownable(msg.sender) {}

    function setMinter(address _minter) external onlyOwner {
        require(_minter != address(0), "Minter invalido");
        minter = _minter;
        emit MinterChanged(_minter);
    }

    function mintItem(
        address to,
        uint256 bannerId,
        uint8 rarity,
        string calldata name_,
        string calldata uri
    ) external onlyMinter returns (uint256 tokenId) {
        tokenId = nextTokenId++;
        itemData[tokenId] = ItemData({
            bannerId: bannerId,
            rarity: rarity,
            name: name_,
            mintedAt: block.timestamp
        });
        _safeMint(to, tokenId);
        _setTokenURI(tokenId, uri);
        emit ItemMinted(tokenId, bannerId, to, rarity, name_);
    }

    function itemsOf(address owner_) external view returns (uint256[] memory ids) {
        uint256 n = balanceOf(owner_);
        ids = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            ids[i] = tokenOfOwnerByIndex(owner_, i);
        }
    }

    // Overrides requeridos por OpenZeppelin 5
    function _update(address to, uint256 tokenId, address auth)
        internal
        override(ERC721, ERC721Enumerable)
        returns (address)
    {
        return super._update(to, tokenId, auth);
    }

    function _increaseBalance(address account, uint128 value)
        internal
        override(ERC721, ERC721Enumerable)
    {
        super._increaseBalance(account, value);
    }

    function tokenURI(uint256 tokenId)
        public
        view
        override(ERC721, ERC721URIStorage)
        returns (string memory)
    {
        return super.tokenURI(tokenId);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC721Enumerable, ERC721URIStorage)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}