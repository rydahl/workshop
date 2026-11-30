import { createFileRoute } from "@tanstack/react-router";
import { isGuest } from "../../lib/guest";
import { appQueries } from "../../queries/apps";
import { query, warm } from "../../queries/warm";
import { LauncherScreen } from "../../screens/LauncherScreen";

export const Route = createFileRoute("/apps/")({
  // Finding apps takes an account; guests see why instead.
  loader: ({ context: { queryClient }, preload }) => warm(queryClient, isGuest() ? [] : [query(appQueries.repos())], { preload }),
  component: LauncherScreen,
});
