import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { derivePhysicalProjectKeyFromPath } from "@t3tools/client-runtime/state/project-grouping";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetShellSnapshotError,
  type OrchestrationV2GetOlderSettledThreadsInput,
  type OrchestrationV2OlderSettledThreadsPage,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// Compile the lazily loaded draft route's ChatView before Vitest starts the test timer.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { useUiStateStore } from "~/uiStateStore";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  PROJECT_WORKSPACE_ROOT,
  answerRpc,
  installFakeEnvironment,
  shellOf,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("loads a project's older settled threads on demand and retries a failed page", async () => {
  using cleanup = new DisposableStack();
  const settings = getClientSettings();
  const { projectExpandedById, setProjectExpanded } = useUiStateStore.getState();
  cleanup.defer(() => __setClientSettingsForTests(settings));
  cleanup.defer(() => useUiStateStore.setState({ projectExpandedById }));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    boringSidebarEnabled: true,
  });
  setProjectExpanded(
    derivePhysicalProjectKeyFromPath(ENVIRONMENT_ID, PROJECT_WORKSPACE_ROOT),
    false,
  );

  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  cleanup.defer(() => style.remove());

  const active = Array.from({ length: 5 }, (_, index) =>
    threadWithHistory(`folder-active-${index}`, 1),
  );
  const older = Array.from({ length: 6 }, (_, index) => ({
    ...threadWithHistory(`folder-settled-${index}`, 1),
    olderSettled: true as const,
  }));
  const before = "2026-04-01T00:00:00.000Z";
  using _environment = installFakeEnvironment([...active, ...older], {
    shellOlderSettledBefore: before,
  });
  const firstReply = Promise.withResolvers<void>();
  const olderPage = {
    snapshotSequence: 1,
    threads: older.map(shellOf),
    counts: [],
  } satisfies OrchestrationV2OlderSettledThreadsPage;
  let retrying = false;
  const readOlder = vi.fn((_input: OrchestrationV2GetOlderSettledThreadsInput) => {
    if (retrying) return Effect.succeed(olderPage);
    return Effect.promise(() => firstReply.promise).pipe(
      Effect.andThen(
        Effect.fail(
          new OrchestrationV2GetShellSnapshotError({ message: "Could not read history" }),
        ),
      ),
    );
  });
  using _read = answerRpc(ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads, readOlder);

  const draftId = DraftId.make("folder-history-draft");
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId);
  cleanup.defer(() => drafts.clearDraftThread(draftId));
  await page.viewport(1400, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });
  const folder = screen
    .getByTestId("sidebar-project-folder")
    .getByRole("button", { name: /^render/ });
  const rows = screen.getByTestId("sidebar-row-folder");
  const more = screen.getByRole("button", { name: "Show 6 more", exact: true });
  const loading = screen.getByRole("button", { name: "Loading", exact: true });

  await expect.element(folder).toHaveAttribute("aria-expanded", "false");
  await expect.element(folder.getByText("11", { exact: true })).toBeVisible();
  expect(rows.all()).toHaveLength(0);
  expect(readOlder).not.toHaveBeenCalled();

  await folder.click();
  await expect.element(more).toBeVisible();
  expect(rows.all()).toHaveLength(5);
  for (const thread of active) {
    await expect.element(rows.filter({ hasText: thread.title })).toBeVisible();
  }
  expect(readOlder).not.toHaveBeenCalled();

  await more.click();
  await expect.element(loading).toHaveAttribute("aria-disabled", "true");
  const request = { before: { settledAt: before }, projectIds: [PROJECT_ID], limit: 25 };
  await expect.poll(() => readOlder.mock.calls[0]?.[0]).toEqual(request);
  expect(rows.all()).toHaveLength(5);
  firstReply.resolve();

  const retry = screen.getByRole("button", { name: "Could not load older threads. Retry" });
  await expect.element(retry).toBeVisible();
  const callsBeforeRetry = readOlder.mock.calls.length;
  retrying = true;
  await retry.click();
  await expect.element(rows).toHaveLength(11);
  expect(readOlder.mock.calls.slice(callsBeforeRetry)).toEqual([[request]]);
  for (const call of readOlder.mock.calls) expect(call).toEqual([request]);
  for (const thread of older) {
    await expect.element(rows.filter({ hasText: thread.title })).toBeVisible();
  }

  await screen.getByRole("button", { name: "Show less", exact: true }).click();
  await expect.element(more).toBeVisible();
  expect(rows.all()).toHaveLength(5);
  for (const thread of active) {
    await expect.element(rows.filter({ hasText: thread.title })).toBeVisible();
  }
});
