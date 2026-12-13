import Link from "next/link";
import { redirect } from "next/navigation";
import { LocalTime } from "@/app/local-time";
import { TrashIcon } from "@/components/icons";
import { FilterSearch } from "@/components/list/filter-panel";
import { FilterGroup, FilterSummary, searchSummary } from "@/components/list/filters";
import { ListControls } from "@/components/list/list-controls";
import { ListPager } from "@/components/list/list-pager";
import { ListSelection, RowCheckbox, SelectAllCheckbox } from "@/components/list/selection";
import { SortMenu } from "@/components/list/sort-menu";
import { listHref, paramValue } from "@/components/list/url";
import { MediaNotice } from "@/components/media-notice";
import { MediaPlayer } from "@/components/media-player";
import { Notice } from "@/components/notice";
import { Main, PageBody } from "@/components/page-main";
import { Badge } from "@/components/ui/badge";
import { cardVariants } from "@/components/ui/card";
import { type ParamRecord, parsePaging } from "@/lib/db/paging";
import { parseSort } from "@/lib/db/sorting";
import { deleteSelectedMedia } from "@/lib/media-actions";
import { mediaEnabled } from "@/lib/media-generation";
import { listMedia, MAX_RETRIES, MEDIA_SORT } from "@/lib/media-store";
import { getSession } from "@/lib/session";
import { RefreshMedia, RetryMedia } from "./controls";

const pathname = "/media";
const failureMessage = {
  "too-long": "The recording was too long. Ask the tutor for a shorter podcast.",
  speech: "The speech service could not finish the recording. Try again later.",
  storage: "Recording storage was unavailable. Try again later.",
};

export default async function MediaPage({ searchParams }: { searchParams: Promise<ParamRecord> }) {
  const owner = (await getSession())?.user.id;
  if (!owner) redirect("/sign-in");
  const params = await searchParams;
  const q = paramValue(params, "q");
  const sort = parseSort(params, MEDIA_SORT);
  const result = await listMedia(owner, q, parsePaging(params), sort);
  if (!result)
    return (
      <Main>
        <Notice heading="My Media is temporarily unavailable">Please try again later.</Notice>
      </Main>
    );
  const { rows, total } = result;
  const deletable = rows.flatMap((row) => (row.state === "generating" ? [] : [row.id]));
  const enabled = mediaEnabled();
  return (
    <Main>
      <PageBody>
        <div className="space-y-2">
          <Link href="/" className="text-sm underline">
            Start page
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">My Media</h1>
          <MediaNotice />
          {!enabled ? <p>Podcast creation and retries are currently unavailable.</p> : null}
        </div>
        <ListSelection allIds={deletable}>
          <ListControls
            actions={
              <>
                {deletable.length < rows.length ? <RefreshMedia /> : null}
                <SortMenu
                  columns={[
                    { id: "date", header: "Date", sortKey: "date", render: () => null },
                    { id: "title", header: "Title", sortKey: "title", render: () => null },
                  ]}
                  defaultLabel="Newest first"
                  sorting={{ pathname, params, sort }}
                />
              </>
            }
            filterCount={q ? 1 : 0}
            filters={{ pathname, params, applied: { q: q ? [q] : [] } }}
            search={
              <FilterGroup label="Search">
                <FilterSearch param="q" label="Search recordings" placeholder="Search title" />
              </FilterGroup>
            }
            groups={null}
            summary={
              <FilterSummary
                count={`${total} ${total === 1 ? "recording" : "recordings"}`}
                parts={searchSummary(q)}
                clearHref={q ? listHref(pathname, params, { q: undefined }) : undefined}
              />
            }
            itemNoun="recording"
            bulkActions={[
              {
                label: "Delete",
                pendingLabel: "Deleting",
                action: deleteSelectedMedia,
                icon: <TrashIcon />,
                destructive: true,
                confirm:
                  "This permanently removes the selected scripts and recordings from My Media. Conversation data and downloaded copies remain.",
              },
            ]}
          />
          {rows.length === 0 ? (
            <p>
              {q
                ? "No recordings match your filter."
                : "No recordings yet. Ask a tutor that offers podcasts to summarize your conversation."}
            </p>
          ) : (
            <div className={cardVariants()}>
              {deletable.length ? (
                <div className="border-b border-foreground/15 px-4 py-2">
                  <SelectAllCheckbox showLabel />
                </div>
              ) : null}
              {/* A single responsive row keeps one native player through viewport changes. */}
              <ul className="divide-y divide-foreground/15">
                {rows.map((row) => (
                  <li key={row.id} className="flex items-start gap-3 p-4">
                    <div className="pt-1">
                      <RowCheckbox id={row.id} label={row.title} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-semibold wrap-anywhere">{row.title}</h2>
                        <Badge>
                          {row.state === "ready"
                            ? "Ready"
                            : row.state === "failed"
                              ? "Failed"
                              : "Generating"}
                        </Badge>
                        <span className="text-sm text-foreground/65">
                          <LocalTime seconds={row.startedAt.getTime() / 1000} />
                        </span>
                      </div>
                      {row.state === "ready" ? (
                        <MediaPlayer id={row.id} title={row.title} />
                      ) : row.state === "generating" ? (
                        <p>You can leave this page and come back later.</p>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <p>
                            {row.interrupted
                              ? "Generation interrupted."
                              : row.failure
                                ? failureMessage[row.failure]
                                : "Could not create the recording."}
                          </p>
                          {row.retries >= MAX_RETRIES ? (
                            <span>Retry limit reached.</span>
                          ) : enabled ? (
                            <RetryMedia id={row.id} />
                          ) : null}
                        </div>
                      )}
                      <details>
                        <summary className="cursor-pointer text-sm font-medium">Script</summary>
                        <div
                          lang={row.script.language}
                          className="mt-2 space-y-2 wrap-anywhere whitespace-pre-wrap"
                        >
                          {row.script.segments.map((turn, i) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: stored scripts are immutable
                            <p key={i}>
                              {row.script.segments.length > 1 ? (
                                <strong>{turn.voice.includes("-Harper:") ? "A" : "B"} · </strong>
                              ) : null}
                              {turn.text}
                            </p>
                          ))}
                        </div>
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ListPager pathname={pathname} params={params} result={result} rowCount={rows.length} />
        </ListSelection>
      </PageBody>
    </Main>
  );
}
