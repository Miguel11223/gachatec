// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./GachaCoin.sol";
import "./GachaItemNFT.sol";

/// @title GachaMachine - Gacha transparente con probabilidades on-chain y sistema Pity
/// @notice Cobra tiradas en GachaCoin (ERC-20), usa probabilidades publicas en puntos base (10000 = 100 %)
///         y garantiza un premio Legendario (rareza 3) tras `pityThreshold` tiradas sin obtenerlo.
contract GachaMachine is AccessControl, ReentrancyGuard {
    bytes32 public constant BANNER_MANAGER_ROLE = keccak256("BANNER_MANAGER_ROLE");
    uint16 public constant TOTAL_BPS = 10000; // 100.00 %
    uint8 public constant LEGENDARY = 3;
    uint256 public constant MAX_MULTI_PULL = 10;

    GachaCoin public immutable coin;
    GachaItemNFT public immutable nft;

    struct Prize {
        string name;
        string uri;
        uint8 rarity; // 0 = Comun, 1 = Raro, 2 = Epico, 3 = Legendario
    }

    struct Banner {
        string name;
        string coverUri;
        uint256 pullPrice;     // en wei de GCH (18 decimales)
        uint256 pityThreshold; // tiradas para garantizar Legendario (ej. 10)
        uint16[4] weights;     // [Comun, Raro, Epico, Legendario], suma = 10000
        bool active;
        uint256 totalPulls;
    }

    Banner[] private banners;
    // bannerId => rarity => lista de premios
    mapping(uint256 => mapping(uint8 => Prize[])) private prizePools;
    // bannerId => jugador => tiradas acumuladas sin Legendario
    mapping(uint256 => mapping(address => uint256)) public pityCounter;

    uint256 private nonce;

    event BannerCreated(uint256 indexed bannerId, string name, uint256 pullPrice, uint256 pityThreshold, uint16[4] weights);
    event BannerStatusChanged(uint256 indexed bannerId, bool active);
    event PrizeAdded(uint256 indexed bannerId, uint8 indexed rarity, string name, string uri);
    event Pulled(
        uint256 indexed bannerId,
        address indexed player,
        uint256 indexed tokenId,
        uint8 rarity,
        string prizeName,
        bool pityTriggered,
        uint256 roll
    );

    modifier bannerExists(uint256 bannerId) {
        require(bannerId < banners.length, "Banner inexistente");
        _;
    }

    constructor(address _coin, address _nft) {
        require(_coin != address(0) && _nft != address(0), "Direccion invalida");
        coin = GachaCoin(payable(_coin));
        nft = GachaItemNFT(_nft);
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(BANNER_MANAGER_ROLE, msg.sender);
    }

    // ============================================================ gestion de banners
    function createBanner(
        string calldata name_,
        string calldata coverUri,
        uint256 pullPrice,
        uint256 pityThreshold,
        uint16[4] calldata weights
    ) external onlyRole(BANNER_MANAGER_ROLE) returns (uint256 bannerId) {
        require(bytes(name_).length > 0, "Nombre vacio");
        require(pullPrice > 0, "Precio debe ser > 0");
        require(pityThreshold >= 2 && pityThreshold <= 100, "Pity entre 2 y 100");
        require(weights[LEGENDARY] > 0, "Probabilidad Legendario debe ser > 0");

        uint256 sum = uint256(weights[0]) + weights[1] + weights[2] + weights[3];
        require(sum == TOTAL_BPS, "Pesos deben sumar 10000");

        banners.push(Banner({
            name: name_,
            coverUri: coverUri,
            pullPrice: pullPrice,
            pityThreshold: pityThreshold,
            weights: weights,
            active: false, // se activa cuando ya tiene premios cargados
            totalPulls: 0
        }));
        bannerId = banners.length - 1;
        emit BannerCreated(bannerId, name_, pullPrice, pityThreshold, weights);
    }

    function addPrize(
        uint256 bannerId,
        uint8 rarity,
        string calldata name_,
        string calldata uri
    ) external onlyRole(BANNER_MANAGER_ROLE) bannerExists(bannerId) {
        require(rarity <= LEGENDARY, "Rareza invalida");
        require(bytes(name_).length > 0, "Nombre vacio");
        prizePools[bannerId][rarity].push(Prize({ name: name_, uri: uri, rarity: rarity }));
        emit PrizeAdded(bannerId, rarity, name_, uri);
    }

    function setBannerActive(uint256 bannerId, bool active_)
        external
        onlyRole(BANNER_MANAGER_ROLE)
        bannerExists(bannerId)
    {
        Banner storage b = banners[bannerId];
        if (active_) {
            for (uint8 r = 0; r <= LEGENDARY; r++) {
                if (b.weights[r] > 0) {
                    require(prizePools[bannerId][r].length > 0, "Faltan premios en una rareza");
                }
            }
        }
        b.active = active_;
        emit BannerStatusChanged(bannerId, active_);
    }

    // ============================================================ tiradas (jugadores)
    function pull(uint256 bannerId) external bannerExists(bannerId) nonReentrant returns (uint256 tokenId) {
        Banner storage b = banners[bannerId];
        require(b.active, "Banner inactivo");

        coin.burnFrom(msg.sender, b.pullPrice);
        tokenId = _executePull(bannerId, b);
    }

    function pullMulti(uint256 bannerId, uint256 count)
        external
        bannerExists(bannerId)
        nonReentrant
        returns (uint256[] memory tokenIds)
    {
        require(count >= 1 && count <= MAX_MULTI_PULL, "Cantidad entre 1 y 10");
        Banner storage b = banners[bannerId];
        require(b.active, "Banner inactivo");

        coin.burnFrom(msg.sender, b.pullPrice * count);
        tokenIds = new uint256[](count);
        for (uint256 i = 0; i < count; i++) {
            tokenIds[i] = _executePull(bannerId, b);
        }
    }

    function _executePull(uint256 bannerId, Banner storage b) internal returns (uint256 tokenId) {
        uint256 rand = uint256(
            keccak256(abi.encodePacked(block.prevrandao, block.timestamp, msg.sender, nonce++, b.totalPulls))
        );
        uint256 roll = rand % TOTAL_BPS;

        uint256 currentPity = pityCounter[bannerId][msg.sender] + 1;
        bool pityTriggered = currentPity >= b.pityThreshold;
        uint8 rarity = pityTriggered ? LEGENDARY : _rarityFromRoll(b.weights, roll);

        if (rarity == LEGENDARY) {
            pityCounter[bannerId][msg.sender] = 0;
        } else {
            pityCounter[bannerId][msg.sender] = currentPity;
        }

        b.totalPulls++;
        Prize[] storage pool = prizePools[bannerId][rarity];
        Prize storage chosen = pool[(rand >> 16) % pool.length];

        tokenId = nft.mintItem(msg.sender, bannerId, rarity, chosen.name, chosen.uri);
        emit Pulled(bannerId, msg.sender, tokenId, rarity, chosen.name, pityTriggered, roll);
    }

    function _rarityFromRoll(uint16[4] storage weights, uint256 roll) internal view returns (uint8) {
        uint256 acc;
        for (uint8 r = 0; r < LEGENDARY; r++) {
            acc += weights[r];
            if (roll < acc) return r;
        }
        return LEGENDARY;
    }

    // ============================================================ consultas
    function bannerCount() external view returns (uint256) {
        return banners.length;
    }

    function getBanner(uint256 bannerId) external view bannerExists(bannerId) returns (Banner memory) {
        return banners[bannerId];
    }

    function getBanners() external view returns (Banner[] memory) {
        return banners;
    }

    function getPrizes(uint256 bannerId, uint8 rarity)
        external
        view
        bannerExists(bannerId)
        returns (Prize[] memory)
    {
        require(rarity <= LEGENDARY, "Rareza invalida");
        return prizePools[bannerId][rarity];
    }

    function getPity(uint256 bannerId, address player)
        external
        view
        bannerExists(bannerId)
        returns (uint256 current, uint256 threshold)
    {
        return (pityCounter[bannerId][player], banners[bannerId].pityThreshold);
    }
}