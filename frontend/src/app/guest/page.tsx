import { redirect } from "next/navigation";

/** Kept for old links: home is the way in for everyone. */
export default function GuestPage() {
  redirect("/");
}
