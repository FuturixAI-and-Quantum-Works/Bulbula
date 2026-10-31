/**
 * What each workspace role can do, in the sentence shown wherever a role is chosen or
 * offered: the members page's confirmation and the invitation a recipient is about to
 * accept. One copy, so the two cannot describe the same role differently.
 */
export const ROLE_CONSEQUENCE = {
  owner: "Owners can do everything in the workspace, including deleting it.",
  admin: "Admins can change workspace settings, invite people, and remove members.",
  member:
    "Members can work with agents, calls and numbers, but cannot change settings or manage people.",
} as const;
