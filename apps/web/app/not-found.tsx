import { Box } from "@voxai/ui";
import { NotFoundBody } from "../components/NotFoundBody";

/**
 * What a URL that matches no route shows. Next does not hand these to a route group's
 * `not-found`, so without this file an unknown address got Next's bare 404 with no way
 * back. It renders outside the dashboard shell, so the page stands on its own.
 */
export default function RootNotFound() {
  return (
    <Box as="main" className="flex min-h-screen items-center justify-center p-6">
      <NotFoundBody />
    </Box>
  );
}
