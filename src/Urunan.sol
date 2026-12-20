// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Urunan
/// @notice Crowdfunding where donations are held by the contract, not by an
///         operator. One contract, many campaigns (mapping), no factory.
///
/// Rules:
/// - Anyone can create a campaign with a goal and a deadline.
/// - Donations are accepted only before the deadline; the creator cannot donate.
/// - Goal reached after the deadline: `withdraw` pays the creator. It can be
///   called by anyone (the money still goes to the creator) so funds cannot get
///   stuck if the creator disappears.
/// - Goal not reached after the deadline: every donor pulls their own refund
///   with `claimRefund` (pull pattern, O(1) per donor).
/// - No admin, no upgrade, no sweep. Nobody can move money except through the
///   two paths above.
contract Urunan {
    struct Campaign {
        address creator;
        string title;
        string description;
        string imageUrl;
        uint256 goal;
        uint256 deadline;
        uint256 raised;
        bool withdrawn;
    }

    uint256 public constant MIN_DURATION = 60;
    uint256 public constant MAX_DURATION = 30 days;
    uint256 public constant MAX_TITLE_LENGTH = 100;
    uint256 public constant MAX_DESCRIPTION_LENGTH = 500;
    uint256 public constant MAX_IMAGE_URL_LENGTH = 300;
    uint256 public constant MAX_NOTE_LENGTH = 200;

    uint256 public campaignCount;
    mapping(uint256 => Campaign) private _campaigns;
    mapping(uint256 => mapping(address => uint256)) public donations;
    /// Creator proceeds that could not be pushed (e.g. the creator is a
    /// contract that rejects ETH). Claimable by the creator via claimProceeds.
    mapping(uint256 => uint256) public pendingProceeds;

    bool private locked;

    event CampaignCreated(
        uint256 indexed id,
        address indexed creator,
        string title,
        uint256 goal,
        uint256 deadline
    );
    event Donated(
        uint256 indexed id,
        address indexed donor,
        uint256 amount,
        uint256 raised,
        string note
    );
    event Withdrawn(uint256 indexed id, address indexed creator, uint256 amount);
    event ProceedsClaimed(uint256 indexed id, uint256 amount);
    event Refunded(uint256 indexed id, address indexed donor, uint256 amount);

    modifier nonReentrant() {
        require(!locked, "reentrant");
        locked = true;
        _;
        locked = false;
    }

    function createCampaign(
        string calldata title,
        string calldata description,
        string calldata imageUrl,
        uint256 goal,
        uint256 durationSeconds
    ) external returns (uint256 id) {
        require(
            bytes(title).length > 0 && bytes(title).length <= MAX_TITLE_LENGTH,
            "invalid title"
        );
        require(
            bytes(description).length <= MAX_DESCRIPTION_LENGTH,
            "description too long"
        );
        require(
            bytes(imageUrl).length <= MAX_IMAGE_URL_LENGTH,
            "image url too long"
        );
        require(goal > 0, "goal required");
        require(durationSeconds >= MIN_DURATION, "duration too short");
        require(durationSeconds <= MAX_DURATION, "duration too long");

        id = ++campaignCount;
        Campaign storage c = _campaigns[id];
        c.creator = msg.sender;
        c.title = title;
        c.description = description;
        c.imageUrl = imageUrl;
        c.goal = goal;
        c.deadline = block.timestamp + durationSeconds;

        emit CampaignCreated(id, msg.sender, title, goal, c.deadline);
    }

    function donate(uint256 id, string calldata note) external payable {
        Campaign storage c = _campaigns[id];
        require(c.creator != address(0), "campaign not found");
        require(block.timestamp < c.deadline, "campaign ended");
        require(msg.sender != c.creator, "creator cannot donate");
        require(msg.value > 0, "donation required");
        require(bytes(note).length <= MAX_NOTE_LENGTH, "note too long");

        c.raised += msg.value;
        donations[id][msg.sender] += msg.value;

        emit Donated(id, msg.sender, msg.value, c.raised, note);
    }

    /// Finalize a successful campaign. Callable by anyone after the deadline:
    /// the payout always goes to the creator. If the creator rejects ETH, the
    /// amount is credited to pendingProceeds and can be pulled later.
    function withdraw(uint256 id) external nonReentrant {
        Campaign storage c = _campaigns[id];
        require(c.creator != address(0), "campaign not found");
        require(block.timestamp >= c.deadline, "still live");
        require(c.raised >= c.goal, "goal not reached");
        require(!c.withdrawn, "already withdrawn");

        c.withdrawn = true;
        uint256 amount = c.raised;

        emit Withdrawn(id, c.creator, amount);

        (bool ok, ) = payable(c.creator).call{value: amount}("");
        if (!ok) {
            pendingProceeds[id] = amount;
        }
    }

    /// Creator pulls proceeds that could not be pushed during withdraw.
    function claimProceeds(uint256 id) external nonReentrant {
        uint256 amount = pendingProceeds[id];
        require(amount > 0, "nothing to claim");
        require(msg.sender == _campaigns[id].creator, "only creator");

        pendingProceeds[id] = 0;

        emit ProceedsClaimed(id, amount);

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "claim failed");
    }

    /// Refund a donation from a campaign that failed to reach its goal.
    /// Pull pattern: each donor pays the gas to get their own money back.
    function claimRefund(uint256 id) external nonReentrant {
        Campaign storage c = _campaigns[id];
        require(c.creator != address(0), "campaign not found");
        require(block.timestamp >= c.deadline, "still live");
        require(c.raised < c.goal, "goal reached");

        uint256 amount = donations[id][msg.sender];
        require(amount > 0, "nothing to refund");

        donations[id][msg.sender] = 0;

        emit Refunded(id, msg.sender, amount);

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        require(ok, "refund failed");
    }

    function getCampaign(uint256 id) external view returns (Campaign memory) {
        require(_campaigns[id].creator != address(0), "campaign not found");
        return _campaigns[id];
    }

    /// Amount `donor` can pull right now (0 if not refundable yet / at all).
    function refundable(uint256 id, address donor) external view returns (uint256) {
        Campaign storage c = _campaigns[id];
        if (c.creator == address(0)) return 0;
        if (block.timestamp < c.deadline) return 0;
        if (c.raised >= c.goal) return 0;
        return donations[id][donor];
    }
}
