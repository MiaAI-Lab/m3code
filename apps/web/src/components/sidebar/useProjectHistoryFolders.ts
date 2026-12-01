import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isListedSettledThread,
  settledShelfFrontier,
  sortOlderSettledScopes,
  unloadedOlderSettledCount,
  wantedOlderSettledPages,
  type OlderSettledScope,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { olderSettledThreads, threadFamilies } from "../../state/threads";
import { resolveProjectExpanded, useUiStateStore } from "../../uiStateStore";
import { groupSidebarThreadsByProject, sidebarFolderExpansionKeys } from "../Sidebar.logic";

const PREVIEW_COUNT = 5;
const MORE_COUNT = 25;
const EMPTY_THREADS: readonly EnvironmentThreadShell[] = [];
const NO_PAGES: ReadonlyMap<EnvironmentId, number> = new Map();
type ScopePage = { readonly scope: OlderSettledScope; readonly pages: number };
type ShelfRequest = readonly [projectKey: string, scopePages: readonly ScopePage[]];

const shelvesAtom = Atom.family((key: string) => {
  const requests = JSON.parse(key) as readonly ShelfRequest[];
  return Atom.make(
    (get) =>
      new Map(requests.map(([id, scopes]) => [id, get(olderSettledThreads.shelfAtom(scopes))])),
  );
});

// Keep the existing Settled shelf for any project not represented by a folder.
const projectRefsKey = ({
  environmentId,
  projectId,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
}) => `${environmentId}:${projectId}`;

export function useProjectHistoryFolders(input: {
  groups: readonly SidebarProjectSnapshot[] | null;
  keepEmpty: (group: SidebarProjectSnapshot) => boolean;
  visibleThreads: readonly EnvironmentThreadShell[];
  activeThreads: readonly EnvironmentThreadShell[];
  settledThreads: readonly EnvironmentThreadShell[];
  defaultScopes: readonly OlderSettledScope[];
  routeThreadKey: string | null;
}) {
  const { groups, visibleThreads, activeThreads, settledThreads, defaultScopes, routeThreadKey } =
    input;
  const expandedById = useUiStateStore((store) => store.projectExpandedById);
  const setProjectExpanded = useUiStateStore((store) => store.setProjectExpanded);
  const [tails, setTails] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [requested, setRequested] = useState<
    ReadonlyMap<string, ReadonlyMap<EnvironmentId, number>>
  >(() => new Map());
  const groupFolders = groupSidebarThreadsByProject(groups ?? [], visibleThreads, () => true);
  const allScopeData = useAtomValue(
    olderSettledThreads.shelfAtom(defaultScopes.map((scope) => ({ scope, pages: 0 }))),
  );
  const covered = new Set(groups?.flatMap((group) => group.memberProjectRefs.map(projectRefsKey)));
  const isInFolder = (thread: EnvironmentThreadShell) => covered.has(projectRefsKey(thread));
  const active = groupSidebarThreadsByProject(groups ?? [], activeThreads, () => true);
  const settled = groupSidebarThreadsByProject(groups ?? [], settledThreads, () => true);

  const plans = groupFolders.map(({ group, threads }, index) => {
    const members = group.memberProjectRefs;
    const scopes = sortOlderSettledScopes(
      [...new Set(members.map((ref) => ref.environmentId))].map((environmentId) => ({
        environmentId,
        projectIds: members
          .filter((ref) => ref.environmentId === environmentId)
          .map((ref) => ref.projectId),
      })),
    );
    const unloaded = unloadedOlderSettledCount({
      olderSettled: (id) => allScopeData.get(id)?.older ?? null,
      scopes,
      threads,
    });
    const activeRows = active[index]!.threads;
    const settledRows = settled[index]!.threads;
    const collapsed = !resolveProjectExpanded(expandedById, sidebarFolderExpansionKeys(group));
    const maximum = tails.get(group.projectKey) ?? PREVIEW_COUNT;
    const total = activeRows.length + settledRows.length + unloaded;
    const settledBudget = collapsed
      ? 0
      : Math.min(Math.max(0, maximum - activeRows.length), settledRows.length + unloaded);
    const scopeKey = JSON.stringify([group.projectKey, scopes]);
    const pages =
      collapsed || settledBudget === 0 ? NO_PAGES : (requested.get(scopeKey) ?? NO_PAGES);
    return {
      group,
      scopes,
      scopeKey,
      pages,
      activeRows,
      settledRows,
      collapsed,
      maximum,
      total,
      settledBudget,
    };
  });
  const requests = plans
    .filter((plan) => plan.settledBudget > 0)
    .map((plan): ShelfRequest => [
      plan.scopeKey,
      plan.scopes.map((scope) => ({ scope, pages: plan.pages.get(scope.environmentId) ?? 0 })),
    ])
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const shelves = useAtomValue(shelvesAtom(JSON.stringify(requests)));
  const mountedKey = JSON.stringify(
    requests.flatMap(([, entries]) => entries.filter(({ pages }) => pages > 0)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the existing thread registry to the pages that open folders need
  useEffect(() => {
    const releases = (JSON.parse(mountedKey) as readonly ScopePage[]).map(({ scope, pages }) =>
      threadFamilies.mountRows(
        appAtomRegistry,
        scope.environmentId,
        olderSettledThreads.rowsKey(scope, pages),
        olderSettledThreads.pageRowsAtom(scope, pages),
      ),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [mountedKey]);

  let nextRequests: Map<string, ReadonlyMap<EnvironmentId, number>> | undefined;
  const folders = plans.flatMap((plan) => {
    const { group, scopeKey, activeRows, settledRows, total, collapsed, maximum } = plan;
    if (total === 0 && !input.keepEmpty(group)) return [];
    const shelf = shelves.get(scopeKey);
    const frontier = shelf ? settledShelfFrontier([...shelf.values()]) : null;
    const listed = settledRows.filter((thread) => isListedSettledThread(thread.source, frontier));
    if (shelf) {
      const wanted = wantedOlderSettledPages({
        requested: plan.pages,
        environments: shelf,
        listedCount: listed.length,
        visibleCount: plan.settledBudget,
      });
      if (wanted !== plan.pages) (nextRequests ??= new Map(requested)).set(scopeKey, wanted);
    }
    const rows = [...activeRows, ...settledRows];
    const routeRow = rows.find(
      (thread) =>
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === routeThreadKey,
    );
    const shown = collapsed
      ? routeRow
        ? [routeRow]
        : []
      : [...activeRows, ...listed].slice(0, maximum);
    const failed = !!shelf && [...shelf.values()].some(({ pages }) => pages.status === "failed");
    const pending = frontier !== null && shown.length < Math.min(maximum, total);
    return [
      {
        group,
        collapsed,
        threads: shown,
        hiddenThreads: collapsed
          ? activeRows.filter((thread) => thread !== routeRow)
          : EMPTY_THREADS,
        hiddenCount: total - shown.length,
        showMoreCount: collapsed ? 0 : Math.min(MORE_COUNT, Math.max(0, total - maximum)),
        canShowLess: !collapsed && maximum > PREVIEW_COUNT,
        loading: !collapsed && pending,
        failed,
        retry: () => {
          for (const scope of plan.scopes) {
            olderSettledThreads.retryPages(
              appAtomRegistry,
              scope,
              plan.pages.get(scope.environmentId) ?? 0,
            );
          }
        },
      },
    ];
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- grows facet-specific RPC subscriptions only when their visible prefix is incomplete
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- records the next page budget after the shelf snapshot commits
    if (nextRequests !== undefined) setRequested(nextRequests);
  }, [nextRequests]);

  const tail = (projectKey: string, expand: boolean) =>
    setTails((current) => {
      if (!expand && !current.has(projectKey)) return current;
      const next = new Map(current);
      if (expand) next.set(projectKey, (current.get(projectKey) ?? PREVIEW_COUNT) + MORE_COUNT);
      else next.delete(projectKey);
      return next;
    });

  return {
    folders: groups === null ? null : folders,
    shelfThreads:
      groups === null ? settledThreads : settledThreads.filter((thread) => !isInFolder(thread)),
    shelfScopes:
      groups === null
        ? defaultScopes
        : defaultScopes.flatMap((scope) => {
            const ids = new Set(
              scope.projectIds ?? allScopeData.get(scope.environmentId)?.older?.counts.keys(),
            );
            for (const thread of settledThreads) {
              if (thread.environmentId === scope.environmentId) ids.add(thread.projectId);
            }
            const projectIds = [...ids].filter(
              (projectId) => !covered.has(projectRefsKey({ ...scope, projectId })),
            );
            return projectIds.length === 0
              ? []
              : [{ environmentId: scope.environmentId, projectIds }];
          }),
    tail,
    toggleFolder: (group: SidebarProjectSnapshot) => {
      const keys = sidebarFolderExpansionKeys(group);
      const isExpanded = resolveProjectExpanded(expandedById, keys);
      if (isExpanded) {
        tail(group.projectKey, false);
        const key = plans.find((plan) => plan.group === group)?.scopeKey;
        if (key !== undefined)
          setRequested((current) => {
            if (!current.has(key)) return current;
            const next = new Map(current);
            next.delete(key);
            return next;
          });
      }
      setProjectExpanded(keys, !isExpanded);
    },
  };
}
