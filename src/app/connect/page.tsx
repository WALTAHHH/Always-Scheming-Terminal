import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/current-user";
import { cancelledUrl, packRequest, readAuthorizeRequest, signInPath, unavailableUrl, type RawParams } from "@/lib/mcp-authorize";
import { mayConnect } from "@/lib/mcp-connections";
import { MCP_SIGN_IN_STAGE } from "@/lib/mcp-oauth";
import { ConnectForm, ConnectMessage } from "./ConnectCard";

export const metadata: Metadata = { title: "Connect an app | Always Scheming", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Claude and ChatGPT send people here to connect their account (decision 023). */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  if (MCP_SIGN_IN_STAGE === "off") notFound();

  const result = readAuthorizeRequest(await searchParams);
  if (result.kind === "refuse") {
    return (
      <ConnectMessage title="This link does not work">
        Only Claude and ChatGPT can connect here. Start again from the app&apos;s own settings.
      </ConnectMessage>
    );
  }
  if (result.kind === "return") redirect(result.url);

  const { request } = result;
  const user = await currentUser();
  if (!user) redirect(signInPath(request));

  const allowed = await mayConnect(user.id).catch((e) => {
    console.error("[connect]", e instanceof Error ? e.message : e);
    return null;
  });
  if (allowed === null) {
    return (
      <ConnectMessage
        title="Connecting is not working right now"
        action={{ href: unavailableUrl(request), label: `Return to ${request.app.name}` }}
      >
        Nothing was connected. Try again in a few minutes.
      </ConnectMessage>
    );
  }
  if (!allowed) {
    return (
      <ConnectMessage
        title="This account can't connect apps"
        action={{ href: cancelledUrl(request), label: `Return to ${request.app.name}` }}
      >
        {user.email ?? "Your account"} can&apos;t connect apps because it is not on AST&apos;s invite list. Nothing was connected.
      </ConnectMessage>
    );
  }

  return (
    <ConnectForm
      appName={request.app.name}
      returnHost={new URL(request.app.redirectUri).host}
      email={user.email}
      userId={user.id}
      packed={packRequest(request)}
    />
  );
}
