import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { Callout, Icon } from "@voxai/ui";

/** The honest limit of knowledge bases today, shown wherever one is managed. */
export function KnowledgeSearchNotice() {
  return (
    <Callout
      title="Agents don't search knowledge bases during calls yet"
      icon={<Icon icon={InformationCircleIcon} />}
    >
      Indexing and search arrive in an upcoming release. Sources you add now will be used then.
    </Callout>
  );
}
