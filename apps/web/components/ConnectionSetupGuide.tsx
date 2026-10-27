import type { ProviderId } from "@voxai/core";
import { Card, Heading, Stack, Text } from "@voxai/ui";

/**
 * The few steps a provider needs that a field label cannot say.
 *
 * Most providers are one API key and need nothing here. The ones below ask for
 * something the user has to make or find elsewhere first, or set up in a way where the
 * form alone leaves them guessing: a base URL that points at their own machine, a
 * webhook secret they must also paste into the carrier's console. Shown above the
 * form, because the order matters: the steps come first, the fields second.
 *
 * Copy here describes what each field does and where it goes. Nothing in it names a
 * value that could be a secret.
 */

type Guide = {
  readonly title: string;
  readonly steps: readonly string[];
  readonly footnote?: string;
};

const GUIDES = [
  {
    providerId: "custom",
    title: "Connect a model server you run or proxy",
    steps: [
      "Base URL: where the server answers, up to and including /v1. Ollama is http://localhost:11434/v1, LM Studio http://localhost:1234/v1 and vLLM http://localhost:8000/v1.",
      "API key: only if the server asks for one. A local Ollama or LM Studio does not, so leave it empty.",
      "Model: you do not enter it here. Each agent names its own model in the builder, using the id your server lists at /models.",
    ],
    footnote:
      "Test calls /models on the base URL, so it checks that the server is reachable, and that the key is accepted when you gave one. The Bulbula engine makes the requests during a call, so localhost means the machine the engine runs on.",
  },
  {
    providerId: "azure-openai",
    title: "Connect an Azure OpenAI resource",
    steps: [
      "Endpoint: the address of your Azure OpenAI resource, such as https://your-resource.openai.azure.com.",
      "API key: one of the two keys under Keys and Endpoint for that resource.",
      "Deployment: you do not enter it here. Each agent names its own deployment in the builder, so one connection serves every deployment on the resource.",
    ],
  },
  {
    providerId: "exotel",
    title: "Connect Exotel",
    steps: [
      "Fill in the account SID, API key, API token and subdomain from API Settings in the Exotel dashboard.",
      "Make up a webhook secret of at least 32 random characters and save it here.",
      "Add the same secret to your Voicebot applet URL as ?secret=… in Exotel. Exotel signs nothing it sends, so this is how Bulbula tells its requests from anyone else's.",
    ],
    footnote:
      "The secret travels in the URL, so it can appear in access logs. Rotate it if those logs are shared.",
  },
  {
    providerId: "vonage",
    title: "Connect Vonage",
    steps: [
      "Create a Voice application in the Vonage dashboard and copy its Application ID.",
      "Paste the full contents of the private.key file downloaded with the application, including the BEGIN and END lines.",
      "Copy the signature secret from API Settings. Bulbula uses it to check that webhooks really come from Vonage.",
    ],
  },
] as const satisfies readonly (Guide & { readonly providerId: ProviderId })[];

export type ConnectionSetupGuideProps = {
  /** The provider's catalogue id. A provider with no guide renders nothing. */
  providerId: string;
};

export function ConnectionSetupGuide({ providerId }: ConnectionSetupGuideProps) {
  const found = GUIDES.find((candidate) => candidate.providerId === providerId);
  if (found === undefined) {
    return null;
  }
  // Widened to `Guide`: the literal tuple's members each have a different `footnote`
  // shape, and the component only needs the common one.
  const guide: Guide = found;

  return (
    <Card variant="sunken" padding="md">
      <Stack gap="sm">
        <Heading level={4} size="sm">
          {guide.title}
        </Heading>
        <Stack as="ol" gap="xs" className="list-decimal ps-5 m-0">
          {guide.steps.map((step) => (
            <Text as="li" key={step} size="sm" tone="muted">
              {step}
            </Text>
          ))}
        </Stack>
        {guide.footnote === undefined ? null : (
          <Text size="xs" tone="subtle">
            {guide.footnote}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
