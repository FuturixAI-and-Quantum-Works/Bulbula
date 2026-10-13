"use client";

import { useState, useTransition } from "react";
import { PlusSignIcon, SearchIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Callout,
  Card,
  Dialog,
  Field,
  Icon,
  Input,
  Row,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  toast,
} from "@voxai/ui";
import { formatMicroDollars } from "@voxai/core";
// The carrier's inventory shape belongs to the telephony adapters rather than to the
// domain contracts: it is what a provider's search returns, not something we define.
import type { AvailableNumber } from "@voxai/providers";
import { buyNumber, searchAvailableNumbers } from "../app/(dashboard)/numbers/actions";

/**
 * Searching a carrier's inventory and buying a number.
 *
 * ## Why search and buy are two steps in one dialog
 *
 * The number a user ends up with is chosen from what the carrier happens to have, so the
 * search results *are* the form's options — there is nothing to fill in until they
 * exist. Splitting them across two dialogs would lose the country and area code between
 * them, and putting the search on the page behind the dialog would leave the results
 * stranded when it closes.
 *
 * ## Why the price is shown per row
 *
 * Buying a number is a recurring charge, and carriers price by number type and region:
 * a local number and a toll-free one in the same country differ several-fold. A list
 * without prices makes that invisible at exactly the moment it is being committed to.
 */

/**
 * The countries offered.
 *
 * A short list rather than every ISO country, because a carrier only sells in the ones
 * it is licensed for and offering all 249 means most choices return nothing. These are
 * the ones the adapters' own tests exercise, and the field accepts any two-letter code
 * on the server, so this is a shortcut rather than a limit.
 */
const COUNTRIES = [
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "GB", name: "United Kingdom" },
  { code: "IN", name: "India" },
  { code: "AU", name: "Australia" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "SG", name: "Singapore" },
] as const;

export type BuyNumberDialogProps = {
  /**
   * Providers this workspace has connected *and* which can provision numbers. Computed
   * on the server, because whether a credential exists is not something the browser
   * should be told how to work out.
   */
  provisioners: readonly { readonly id: string; readonly name: string }[];
};

export function BuyNumberDialog({ provisioners }: BuyNumberDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [provider, setProvider] = useState(provisioners[0]?.id ?? "");
  const [country, setCountry] = useState("US");
  const [areaCode, setAreaCode] = useState("");
  const [results, setResults] = useState<readonly AvailableNumber[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSearching, startSearch] = useTransition();
  const [isBuying, startBuy] = useTransition();
  /** Which number is being bought, so only its row shows a spinner. */
  const [buyingNumber, setBuyingNumber] = useState<string | null>(null);

  function handleSearch(): void {
    setError(null);
    setResults(null);
    startSearch(async () => {
      const trimmedAreaCode = areaCode.trim();
      const result = await searchAvailableNumbers(
        trimmedAreaCode === ""
          ? { provider, country }
          : { provider, country, areaCode: trimmedAreaCode },
      );

      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setResults(result.numbers);
    });
  }

  function handleBuy(candidate: AvailableNumber): void {
    setError(null);
    setBuyingNumber(candidate.phoneNumber);
    startBuy(async () => {
      const result = await buyNumber({
        provider,
        phoneNumber: candidate.phoneNumber,
        country: candidate.country,
      });

      setBuyingNumber(null);

      if (result.status === "error") {
        setError(result.message);
        return;
      }

      toast.success(`${candidate.phoneNumber} is yours. Point it at an agent to take calls.`);
      setIsOpen(false);
      setResults(null);
    });
  }

  return (
    <>
      <Button
        variant="primary"
        startIcon={<Icon icon={PlusSignIcon} />}
        onClick={() => setIsOpen(true)}
      >
        Buy a number
      </Button>

      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="Buy a number"
        description="Search a connected carrier's inventory. Buying starts a monthly charge on their account."
        wide
      >
        <Stack gap="lg">
          {provisioners.length === 0 ? (
            <Callout tone="warning" title="No carrier can provision numbers yet">
              Connect Twilio, Plivo, or Telnyx in Settings → Providers first. Exotel and SIP
              trunks have no provisioning API, so their numbers are bought at the provider and
              added here.
            </Callout>
          ) : (
            <>
              {/*
                `stackOnMobile` so three controls side by side at 1200px become a column at
                390px rather than being squeezed to unusable widths.
              */}
              <Row gap="md" align="end" stackOnMobile>
                <Field label="Carrier" className="grow">
                  {(control) => (
                    <Select
                      {...control}
                      value={provider}
                      onChange={(event) => setProvider(event.target.value)}
                    >
                      {provisioners.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>

                <Field label="Country" className="grow">
                  {(control) => (
                    <Select
                      {...control}
                      value={country}
                      onChange={(event) => setCountry(event.target.value)}
                    >
                      {COUNTRIES.map((option) => (
                        <option key={option.code} value={option.code}>
                          {option.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>

                <Field
                  label="Area code"
                  hint="Optional. Narrows the search to one region."
                  className="grow"
                >
                  {(control) => (
                    <Input
                      {...control}
                      inputMode="numeric"
                      placeholder="415"
                      maxLength={6}
                      value={areaCode}
                      onChange={(event) => setAreaCode(event.target.value)}
                    />
                  )}
                </Field>

                <Button
                  variant="secondary"
                  loading={isSearching}
                  startIcon={<Icon icon={SearchIcon} />}
                  onClick={handleSearch}
                >
                  Search
                </Button>
              </Row>

              {error === null ? null : (
                <Callout tone="danger" title="The carrier could not be searched" live>
                  {error}
                </Callout>
              )}

              {results === null ? null : results.length === 0 ? (
                <Callout tone="info" title="No numbers available">
                  {areaCode.trim() === ""
                    ? "This carrier has nothing available in that country right now. Try another country or another carrier."
                    : `Nothing available in area code ${areaCode.trim()}. Try without an area code, or a different one.`}
                </Callout>
              ) : (
                <Card padding="none" elevation="sunken">
                  <Table caption="Numbers available to buy" captionVisible>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Number</TableHeaderCell>
                        <TableHeaderCell>Region</TableHeaderCell>
                        <TableHeaderCell>Can do</TableHeaderCell>
                        <TableHeaderCell align="end">Monthly</TableHeaderCell>
                        <TableHeaderCell labelHidden>Buy</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {results.map((candidate) => (
                        <TableRow key={candidate.phoneNumber}>
                          <TableCell nowrap>
                            <Text size="sm" mono>
                              {candidate.phoneNumber}
                            </Text>
                          </TableCell>
                          <TableCell>{candidate.region ?? candidate.country}</TableCell>
                          <TableCell nowrap>
                            <Row gap="xs" align="center">
                              {/*
                                Capabilities matter before buying: an outbound campaign
                                needs voice, and a number without it is useless for this
                                product however cheap it is.
                              */}
                              {candidate.capabilities.voice ? (
                                <Badge tone="success" size="sm">
                                  Voice
                                </Badge>
                              ) : (
                                <Badge tone="danger" size="sm">
                                  No voice
                                </Badge>
                              )}
                              {candidate.capabilities.sms ? (
                                <Badge tone="neutral" size="sm">
                                  SMS
                                </Badge>
                              ) : null}
                            </Row>
                          </TableCell>
                          <TableCell align="end" nowrap tabular>
                            {candidate.monthlyCostMicros === undefined
                              ? // The carrier did not say. Better than implying free.
                                "Not quoted"
                              : formatMicroDollars(candidate.monthlyCostMicros)}
                          </TableCell>
                          <TableCell align="end" nowrap>
                            <Button
                              variant="secondary"
                              size="sm"
                              // Only this row spins, and every row is blocked while any
                              // purchase is in flight — two purchases at once is a
                              // double charge nobody intended.
                              loading={isBuying && buyingNumber === candidate.phoneNumber}
                              disabled={isBuying || !candidate.capabilities.voice}
                              onClick={() => handleBuy(candidate)}
                            >
                              Buy
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
              )}
            </>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
