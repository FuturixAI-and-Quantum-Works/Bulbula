import { redirect } from "next/navigation";

/**
 * The old address of the Usage page.
 *
 * This page used to hold the rates a workspace paid its providers. Usage replaced it and
 * shows quantities only, but links to `/settings/costs` still exist in bookmarks and on
 * other pages, so the address keeps working and lands on the page that took its place.
 */
export default function CostsSettingsPage(): never {
  redirect("/settings/usage");
}
