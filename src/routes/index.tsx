import { createFileRoute, redirect } from "@tanstack/react-router";
import { isGuest } from "../lib/guest";

export const Route = createFileRoute("/")({
  // Apps is home; guests have no apps of their own, so theirs is Repos.
  beforeLoad: () => {
    throw redirect({ to: isGuest() ? "/repos" : "/apps", replace: true });
  },
});
