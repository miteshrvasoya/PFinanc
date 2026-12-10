# Permissions & Authorization Model — PFinanc

PFinanc provides a dual-layer security model: **Household Multi-Tenancy Boundary** and **Account-Level Access Control**.

---

## 1. Household Roles

| Role | Dashboard | View Transactions | Record Txn in Own Accounts | Record Txn in Shared Accounts | Manage Accounts | Add Members | Change Member Roles |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`OWNER`** | Full | All | Yes | Yes | Yes | Yes | **Yes** |
| **`ADMIN`** | Full | All | Yes | Yes | Yes | Yes | No |
| **`MEMBER`** | Filtered | Accessible | Yes | Yes | No | No | No |
| **`VIEWER`** | Read-Only | Read-Only | No | No | No | No | No |

### Per-member switches

On top of the role, the owner or an admin can turn these off for a member or viewer: **add transactions**, **see investments**, **use the AI advisor and voice entry**. They apply immediately. Owners and admins always have all three, and viewers can never add transactions. Admins can manage members and viewers but not other admins; only the owner changes roles, hands over ownership or manages admins. Members can be paused (locked out, nothing deleted) or removed.

Not covered by the switches: the dashboard's net-worth figures and the Angel One integration screens still follow the role only.

---

## 2. Account Ownership & Visibility

1. **Private Account**:
   - Belongs to an individual member (e.g., `Owner - HDFC Bank`).
   - Accessible by the account owner, Household Owner, and Household Admins.
   - Other standard members cannot view or post transactions into this account.

2. **Shared Account**:
   - Flagged with `is_shared = true` (e.g., `Family Cash Reserve`, `Joint Savings`).
   - Accessible by all active members of the household for recording shared domestic expenses or receiving transfers.

3. **Explicit Sharing (`account_access`)**:
   - Grants individual read, write, or admin permissions on specific private accounts to specific family members.
