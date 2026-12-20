// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Urunan} from "../src/Urunan.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function deal(address, uint256) external;
}

/// Creator contract that can reject incoming ETH, to exercise the
/// pendingProceeds fallback path.
contract RejectingCreator {
    Urunan public immutable urunan;
    bool public acceptEth;

    constructor(Urunan _urunan) {
        urunan = _urunan;
    }

    function setAccept(bool v) external {
        acceptEth = v;
    }

    function create(string calldata title, uint256 goal, uint256 duration)
        external
        returns (uint256)
    {
        return urunan.createCampaign(title, "", "", goal, duration);
    }

    function claim(uint256 id) external {
        urunan.claimProceeds(id);
    }

    receive() external payable {
        require(acceptEth, "reject");
    }
}

/// Donor contract that tries to re-enter claimRefund from its receive hook.
contract ReentrantDonor {
    Urunan public immutable urunan;
    uint256 public id;
    uint256 public received;
    bool private attacking;

    constructor(Urunan _urunan) {
        urunan = _urunan;
    }

    function donateTo(uint256 _id) external payable {
        id = _id;
        urunan.donate{value: msg.value}(_id, "reenter");
    }

    function attack() external {
        attacking = true;
        urunan.claimRefund(id);
    }

    receive() external payable {
        received += msg.value;
        if (attacking) {
            attacking = false;
            (bool ok, ) = address(urunan).call(
                abi.encodeWithSignature("claimRefund(uint256)", id)
            );
            require(!ok, "reentrancy should fail");
        }
    }
}

contract UrunanTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    Urunan urunan;

    address creator = address(0xC4EA70);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address carol = address(0xCA201);

    uint256 constant GOAL = 5 ether;
    uint256 constant DURATION = 600;

    function setUp() public {
        urunan = new Urunan();
        vm.deal(creator, 100 ether);
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(carol, 100 ether);
    }

    // ---------------------------------------------------------------- helpers

    function _create(uint256 goal, uint256 duration) internal returns (uint256 id) {
        vm.prank(creator);
        id = urunan.createCampaign("Buku untuk SD", "20 buku", "https://example.com/buku.jpg", goal, duration);
    }

    function _donate(address donor, uint256 id, uint256 amount, string memory note) internal {
        vm.prank(donor);
        urunan.donate{value: amount}(id, note);
    }

    function _expectRevert(bytes memory callData, uint256 value, string memory reason) internal {
        (bool ok, bytes memory ret) = address(urunan).call{value: value}(callData);
        require(!ok, "expected revert");
        if (bytes(reason).length > 0 && ret.length >= 68) {
            bytes memory data = new bytes(ret.length - 4);
            for (uint256 i = 4; i < ret.length; i++) {
                data[i - 4] = ret[i];
            }
            string memory got = abi.decode(data, (string));
            require(
                keccak256(bytes(got)) == keccak256(bytes(reason)),
                string.concat("wrong reason: ", got)
            );
        }
    }

    function _str(uint256 len) internal pure returns (string memory) {
        bytes memory b = new bytes(len);
        for (uint256 i = 0; i < len; i++) {
            b[i] = "a";
        }
        return string(b);
    }

    // ----------------------------------------------------------------- create

    function test_createCampaign() public {
        uint256 before = block.timestamp;
        uint256 id = _create(GOAL, DURATION);

        require(id == 1, "id starts at 1");
        require(urunan.campaignCount() == 1, "count");

        Urunan.Campaign memory c = urunan.getCampaign(1);
        require(c.creator == creator, "creator");
        require(keccak256(bytes(c.title)) == keccak256("Buku untuk SD"), "title");
        require(keccak256(bytes(c.description)) == keccak256("20 buku"), "desc");
        require(keccak256(bytes(c.imageUrl)) == keccak256("https://example.com/buku.jpg"), "image");
        require(c.goal == GOAL, "goal");
        require(c.deadline == before + DURATION, "deadline");
        require(c.raised == 0, "raised");
        require(!c.withdrawn, "withdrawn");
    }

    function test_createCampaign_secondId() public {
        _create(GOAL, DURATION);
        uint256 id2 = _create(1 ether, 120);
        require(id2 == 2, "second id");
        require(urunan.campaignCount() == 2, "count 2");
    }

    function test_createCampaign_validation() public {
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", "", "d", "", GOAL, DURATION),
            0,
            "invalid title"
        );
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", _str(101), "d", "", GOAL, DURATION),
            0,
            "invalid title"
        );
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", "t", _str(501), "", GOAL, DURATION),
            0,
            "description too long"
        );
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", "t", "d", _str(301), GOAL, DURATION),
            0,
            "image url too long"
        );
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", "t", "d", "", 0, DURATION),
            0,
            "goal required"
        );
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", "t", "d", "", GOAL, 59),
            0,
            "duration too short"
        );
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("createCampaign(string,string,string,uint256,uint256)", "t", "d", "", GOAL, 30 days + 1),
            0,
            "duration too long"
        );
    }

    // ----------------------------------------------------------------- donate

    function test_donate_updatesStateAndBalance() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, 2 ether, "semangat");

        Urunan.Campaign memory c = urunan.getCampaign(id);
        require(c.raised == 2 ether, "raised");
        require(urunan.donations(id, alice) == 2 ether, "donation");
        require(address(urunan).balance == 2 ether, "balance");
    }

    function test_donate_accumulatesPerDonor() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, 1 ether, "");
        _donate(alice, id, 2 ether, "");
        _donate(bob, id, 1 ether, "");

        require(urunan.donations(id, alice) == 3 ether, "alice total");
        require(urunan.donations(id, bob) == 1 ether, "bob total");
        require(urunan.getCampaign(id).raised == 4 ether, "raised");
    }

    function test_donate_creatorCannotDonate() public {
        uint256 id = _create(GOAL, DURATION);
        vm.prank(creator);
        _expectRevert(
            abi.encodeWithSignature("donate(uint256,string)", id, ""),
            1 ether,
            "creator cannot donate"
        );
    }

    function test_donate_rejectsZero() public {
        uint256 id = _create(GOAL, DURATION);
        vm.prank(alice);
        _expectRevert(
            abi.encodeWithSignature("donate(uint256,string)", id, ""),
            0,
            "donation required"
        );
    }

    function test_donate_rejectsAfterDeadline() public {
        uint256 id = _create(GOAL, DURATION);
        vm.warp(block.timestamp + DURATION);
        vm.prank(alice);
        _expectRevert(
            abi.encodeWithSignature("donate(uint256,string)", id, ""),
            1 ether,
            "campaign ended"
        );
    }

    function test_donate_rejectsUnknownCampaign() public {
        vm.prank(alice);
        _expectRevert(
            abi.encodeWithSignature("donate(uint256,string)", 99, ""),
            1 ether,
            "campaign not found"
        );
    }

    // ---------------------------------------------------------------- withdraw

    function test_withdraw_paysCreatorFromAnyone() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, 5 ether, "");
        _donate(bob, id, 1 ether, ""); // over the goal: allowed until deadline

        vm.warp(urunan.getCampaign(id).deadline);

        uint256 creatorBefore = creator.balance;
        vm.prank(carol); // a random caller, not the creator
        urunan.withdraw(id);

        require(creator.balance == creatorBefore + 6 ether, "creator paid");
        require(address(urunan).balance == 0, "contract empty");
        require(urunan.getCampaign(id).withdrawn, "withdrawn flag");
    }

    function test_withdraw_rejectsBeforeDeadline() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, GOAL, "");

        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("withdraw(uint256)", id), 0, "still live");
    }

    function test_withdraw_rejectsWhenGoalNotReached() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, 4 ether, "");
        vm.warp(block.timestamp + DURATION);

        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("withdraw(uint256)", id), 0, "goal not reached");
    }

    function test_withdraw_rejectsTwice() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, GOAL, "");
        vm.warp(block.timestamp + DURATION);

        vm.prank(alice);
        urunan.withdraw(id);

        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("withdraw(uint256)", id), 0, "already withdrawn");
    }

    function test_withdraw_rejectsUnknownCampaign() public {
        _expectRevert(abi.encodeWithSignature("withdraw(uint256)", 7), 0, "campaign not found");
    }

    function test_withdraw_fallbackToPendingProceedsWhenCreatorRejectsEth() public {
        RejectingCreator rc = new RejectingCreator(urunan);
        uint256 id = rc.create("Rejecting", 2 ether, DURATION);

        _donate(alice, id, 2 ether, "");
        vm.warp(urunan.getCampaign(id).deadline);

        vm.prank(bob);
        urunan.withdraw(id);

        require(urunan.getCampaign(id).withdrawn, "withdrawn");
        require(urunan.pendingProceeds(id) == 2 ether, "pending credited");
        require(address(urunan).balance == 2 ether, "still in contract");

        // Only the creator can claim.
        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("claimProceeds(uint256)", id), 0, "only creator");

        // Creator accepts ETH now (the receive hook checks the flag).
        rc.setAccept(true);
        uint256 rcBefore = address(rc).balance;
        rc.claim(id);
        require(address(rc).balance == rcBefore + 2 ether, "creator contract paid");
        require(urunan.pendingProceeds(id) == 0, "pending cleared");
        require(address(urunan).balance == 0, "contract empty");

        vm.prank(creator);
        _expectRevert(abi.encodeWithSignature("claimProceeds(uint256)", id), 0, "nothing to claim");
    }

    // ------------------------------------------------------------ claimRefund

    function test_claimRefund_returnsDonationsWhenFailed() public {
        uint256 id = _create(10 ether, DURATION);
        _donate(alice, id, 2 ether, "");
        _donate(alice, id, 1 ether, "");
        _donate(bob, id, 1 ether, "");

        vm.warp(urunan.getCampaign(id).deadline);

        require(urunan.refundable(id, alice) == 3 ether, "refundable alice");
        require(urunan.refundable(id, bob) == 1 ether, "refundable bob");
        require(urunan.refundable(id, carol) == 0, "refundable carol");

        uint256 aliceBefore = alice.balance;
        vm.prank(alice);
        urunan.claimRefund(id);

        require(alice.balance == aliceBefore + 3 ether, "alice refund");
        require(urunan.donations(id, alice) == 0, "alice cleared");
        require(address(urunan).balance == 1 ether, "bob's donation still held");

        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("claimRefund(uint256)", id), 0, "nothing to refund");

        uint256 bobBefore = bob.balance;
        vm.prank(bob);
        urunan.claimRefund(id);
        require(bob.balance == bobBefore + 1 ether, "bob refund");
        require(address(urunan).balance == 0, "contract empty");
    }

    function test_claimRefund_rejectsBeforeDeadline() public {
        uint256 id = _create(10 ether, DURATION);
        _donate(alice, id, 1 ether, "");

        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("claimRefund(uint256)", id), 0, "still live");
    }

    function test_claimRefund_rejectsWhenGoalReached() public {
        uint256 id = _create(GOAL, DURATION);
        _donate(alice, id, GOAL, "");
        vm.warp(urunan.getCampaign(id).deadline);

        vm.prank(alice);
        _expectRevert(abi.encodeWithSignature("claimRefund(uint256)", id), 0, "goal reached");
    }

    function test_claimRefund_rejectsNonDonor() public {
        uint256 id = _create(10 ether, DURATION);
        _donate(alice, id, 1 ether, "");
        vm.warp(urunan.getCampaign(id).deadline);

        vm.prank(carol);
        _expectRevert(abi.encodeWithSignature("claimRefund(uint256)", id), 0, "nothing to refund");
    }

    function test_claimRefund_blocksReentrancy() public {
        uint256 id = _create(10 ether, DURATION);
        ReentrantDonor attacker = new ReentrantDonor(urunan);
        vm.deal(address(attacker), 5 ether);
        attacker.donateTo{value: 1 ether}(id);

        vm.warp(urunan.getCampaign(id).deadline);

        attacker.attack();

        require(attacker.received() == 1 ether, "paid exactly once");
        require(urunan.donations(id, address(attacker)) == 0, "donation cleared");
        require(address(urunan).balance == 0, "contract empty");
    }

    // ------------------------------------------------------------------ views

    function test_getCampaign_rejectsUnknown() public {
        (bool ok, ) = address(urunan).call(
            abi.encodeWithSignature("getCampaign(uint256)", 0)
        );
        require(!ok, "unknown campaign reverts");
    }

    function test_refundable_isZeroWhileLive() public {
        uint256 id = _create(10 ether, DURATION);
        _donate(alice, id, 1 ether, "");
        require(urunan.refundable(id, alice) == 0, "not refundable while live");
    }
}
