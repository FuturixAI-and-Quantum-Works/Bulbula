"use client";

import { useState } from "react";
import { ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Button, Card, Icon, Stack } from "@voxai/ui";

export type AdvancedIndexingSectionProps = {
  children: React.ReactNode;
};

/** A collapsed card for settings most people never change. */
export function AdvancedIndexingSection({ children }: AdvancedIndexingSectionProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Card variant="sunken">
      <Stack gap="md">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={isOpen}
          startIcon={<Icon icon={isOpen ? ArrowDown01Icon : ArrowRight01Icon} />}
          onClick={() => setIsOpen((open) => !open)}
          className="self-start"
        >
          Advanced: indexing service
        </Button>
        {isOpen ? children : null}
      </Stack>
    </Card>
  );
}
