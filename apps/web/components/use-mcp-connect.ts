"use client";

import { useEffect, useEffectEvent, useState, useTransition } from "react";
import { directoryKeyValue, directoryServerUrl, type McpDirectoryEntry } from "@voxai/core";
import { toast } from "@voxai/ui";
import { addMcpServer } from "../app/(dashboard)/tools/actions";
import type { FieldErrors } from "../lib/action-result";
import { appConnectedMessageSchema } from "../lib/mcp-sign-in-outcome";

/**
 * The state and steps of connecting one MCP server, shared by the dialog on an agent
 * page and the Add tool page, so the two cannot drift in what they ask for or in how a
 * refusal is worded.
 *
 * Connecting finds out how the server signs in. One that uses OAuth sends the person to
 * its sign-in page (in a pop-up where `popup` is set, so an agent being edited keeps its
 * unsaved changes, otherwise in this window); one that needs no sign-in, or is given a
 * secret header, is connected at once. Either way a wrong URL or a refused sign-in is
 * found here, with the server's own reason, rather than on a call.
 *
 * What to do on success is the caller's: the dialog closes and toasts, the page shows a
 * confirmation beside the form.
 */

export type McpConnectStep =
  | { readonly kind: "pick" }
  | { readonly kind: "details"; readonly entry: McpDirectoryEntry | null };

export type McpConnectedApp = {
  readonly name: string;
  /** Null when a pop-up reported it, since the pop-up does not say how many. */
  readonly toolCount: number | null;
};

export type UseMcpConnectOptions = {
  /** Opens the sign-in in a pop-up and stays on this page. */
  popup: boolean;
  onConnected: (app: McpConnectedApp) => void;
};

export function useMcpConnect({ popup, onConnected }: UseMcpConnectOptions) {
  const [isWaitingForPopup, setIsWaitingForPopup] = useState(false);
  const [step, setStep] = useState<McpConnectStep>({ kind: "pick" });
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [authHeaderName, setAuthHeaderName] = useState("Authorization");
  const [authValue, setAuthValue] = useState("");
  /** A directory server's subdomain, or its pasted URL, as typed. */
  const [account, setAccount] = useState("");
  /** A directory server's key, without the header name or `Bearer ` it is sent with. */
  const [key, setKey] = useState("");
  const [needsClient, setNeedsClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [isPending, startTransition] = useTransition();

  function reset(): void {
    setStep({ kind: "pick" });
    setName("");
    setUrl("");
    setClientId("");
    setClientSecret("");
    setAuthHeaderName("Authorization");
    setAuthValue("");
    setAccount("");
    setKey("");
    setNeedsClient(false);
    setError(null);
    setFieldErrors({});
    setIsWaitingForPopup(false);
  }

  function choose(entry: McpDirectoryEntry | null): void {
    setStep({ kind: "details", entry });
    setName(entry?.name ?? "");
    setUrl("");
    setAccount("");
    setKey("");
    setNeedsClient(false);
    setError(null);
    setFieldErrors({});
  }

  function back(): void {
    setStep({ kind: "pick" });
    setNeedsClient(false);
    setError(null);
    setFieldErrors({});
  }

  const reportConnected = useEffectEvent((app: McpConnectedApp) => {
    setIsWaitingForPopup(false);
    onConnected(app);
  });

  /*
    The pop-up's report. Only from our own origin, and only in the shape we post, so
    another window cannot make this page claim an app was connected.
  */
  useEffect(() => {
    if (!popup) return;
    function handleMessage(event: MessageEvent): void {
      if (event.origin !== window.location.origin) return;
      const parsed = appConnectedMessageSchema.safeParse(event.data);
      if (!parsed.success) return;
      if (!parsed.data.ok) {
        setIsWaitingForPopup(false);
        toast.error("The app was not connected.");
        return;
      }
      reportConnected({ name: parsed.data.name ?? "The app", toolCount: null });
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [popup]);

  const entry = step.kind === "details" ? step.entry : null;
  const isCustom = step.kind === "details" && entry === null;
  const asksForClient = entry?.signIn === "oauth_app" || needsClient;
  const asksForAccount = entry?.account !== undefined || entry?.pastedUrl !== undefined;
  const signsIn = entry?.signIn === "oauth" || entry?.signIn === "oauth_app";

  const canSubmit = !(
    name.trim() === "" ||
    (isCustom && url.trim() === "") ||
    (asksForAccount && account.trim() === "") ||
    (entry?.key !== undefined && key.trim() === "") ||
    (asksForClient && (clientId.trim() === "" || clientSecret.trim() === ""))
  );

  const submitLabel =
    entry === null ? "Connect" : signsIn ? `Sign in to ${entry.name}` : `Connect ${entry.name}`;

  function submit(): void {
    setError(null);
    setFieldErrors({});
    const serverUrl = entry === null ? url : directoryServerUrl(entry, account);
    if (serverUrl === null) {
      const message =
        entry?.account === undefined
          ? "Paste the server's full URL."
          : `Enter just the ${entry.account.label.toLowerCase()}, such as ${entry.account.placeholder}.`;
      setFieldErrors({ url: message });
      setError(message);
      return;
    }
    const directoryKey = entry?.key;
    startTransition(async () => {
      const result = await addMcpServer({
        name,
        url: serverUrl,
        authHeaderName: directoryKey === undefined ? authHeaderName : directoryKey.header,
        authValue: directoryKey === undefined ? authValue : directoryKeyValue(directoryKey, key),
        clientId,
        clientSecret,
        popup,
      });
      if (result.status === "invalid") {
        setFieldErrors(result.fieldErrors);
        setError(result.message);
        return;
      }
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      if (result.status === "needs_client") {
        setNeedsClient(true);
        setError(result.message);
        return;
      }
      if (result.status === "redirect") {
        if (popup) {
          const opened = window.open(result.url, "voxai-connect-app", "popup,width=560,height=760");
          if (opened !== null) {
            setIsWaitingForPopup(true);
            return;
          }
          // A blocked pop-up falls back to the full-page sign-in.
        }
        window.location.assign(result.url);
        return;
      }
      onConnected({ name, toolCount: result.toolCount });
    });
  }

  return {
    step,
    entry,
    isCustom,
    asksForClient,
    asksForAccount,
    signsIn,
    canSubmit,
    submitLabel,
    isBusy: isPending || isWaitingForPopup,
    needsClient,
    error,
    fieldErrors,
    name,
    setName,
    url,
    setUrl,
    clientId,
    setClientId,
    clientSecret,
    setClientSecret,
    authHeaderName,
    setAuthHeaderName,
    authValue,
    setAuthValue,
    account,
    setAccount,
    key,
    setKey,
    choose,
    back,
    reset,
    submit,
  };
}

export type McpConnect = ReturnType<typeof useMcpConnect>;
