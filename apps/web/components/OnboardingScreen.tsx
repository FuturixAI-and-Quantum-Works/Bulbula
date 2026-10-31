"use client";

import { useState } from "react";
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { Badge, Icon } from "@voxai/ui";
import { AuthCard } from "./AuthCard";
import { AuthWorkspacePreview } from "./AuthWorkspacePreview";
import { OnboardingForm } from "./OnboardingForm";

/**
 * The onboarding screen: the frame, the form, and the panel that previews the workspace
 * name in the sidebar.
 *
 * One client component rather than a server page composing two, because the panel shows
 * what the field says as it is typed, so the name has to live above both. The page still
 * does the server work, the session and the zone list, and passes the result down.
 */

export type OnboardingScreenProps = {
  /** Where to go once the workspace exists. Already validated by the page. */
  nextPath: string;
  timezones: readonly string[];
};

export function OnboardingScreen({ nextPath, timezones }: OnboardingScreenProps) {
  const [name, setName] = useState("");

  return (
    <AuthCard
      lead={
        <Badge tone="success" startIcon={<Icon icon={CheckmarkCircle02Icon} />}>
          Account created
        </Badge>
      }
      title="Create your workspace"
      description="A workspace holds your agents, numbers and calls. Everything here can be changed later in settings."
      aside={<AuthWorkspacePreview name={name} />}
      asideLabel="What a workspace holds"
      tagline={{ line: "One workspace per team, with its own providers." }}
    >
      <OnboardingForm
        nextPath={nextPath}
        timezones={timezones}
        name={name}
        onNameChange={setName}
      />
    </AuthCard>
  );
}
