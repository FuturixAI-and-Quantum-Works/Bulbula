import type { Metadata } from "next";
import Link from "next/link";
import { PlusSignIcon, TelephoneIcon } from "@hugeicons/core-free-icons";
import { ButtonLink, Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Numbers" };

/**
 * Phone numbers.
 *
 * The bridge between an agent and the telephone network. A number is bought from or
 * imported out of a carrier, then pointed at an agent, and until that is done an
 * inbound agent has no way for anyone to reach it.
 */
export default async function NumbersPage() {
  await requireWorkspace("/numbers");

  return (
    <PageBody>
      <PageHeader
        title="Numbers"
        description="The numbers your agents answer on and place calls from, and which agent handles each one."
        actions={
          <ButtonLink
            as={Link}
            href="/numbers"
            variant="primary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            Add a number
          </ButtonLink>
        }
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={TelephoneIcon} size="display" />}
            title="No numbers yet"
            description="Buy a number through a connected carrier or import one you already own, then point it at the agent that should answer it."
            action={
              <ButtonLink
                as={Link}
                href="/numbers"
                variant="primary"
                startIcon={<Icon icon={PlusSignIcon} />}
              >
                Add a number
              </ButtonLink>
            }
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
