import { Button, Card, CardBody, EmptyState, PageHeader, SkeletonLines, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleCheck, CirclePlay } from "lucide-react";
import type { ApiSchema } from "@salesforce/contracts/client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActionErrorPopup } from "../components/error-popup";
import { LearnThumbnail, LearnVideoPlayer } from "../components/learn-media";
import { QueryError } from "../components/query-error";
import { useApi } from "../lib/app-context";
import { learnKeys, learnTracksQueryOptions, setLessonWatched, TRACK_LABEL, youtubeEmbedUrl } from "../lib/learn";

type Track = ApiSchema<"LearnTracks">["tracks"][number];
type Module = Track["modules"][number];
type Lesson = Module["lessons"][number];

const durationText = (minutes: number | null) => (minutes === null ? null : `${minutes} min`);

/** Computer screen (Tailwind `lg`): the progress card and the whole-track column exist only there (owner 2026-12-16). */
const WIDE = "(min-width: 1024px)";
function useWideScreen(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia?.(WIDE);
      query?.addEventListener?.("change", changed);
      return () => query?.removeEventListener?.("change", changed);
    },
    () => window.matchMedia?.(WIDE).matches ?? false,
  );
}

export function LearnPage() {
  const api = useApi();
  const query = useQuery(learnTracksQueryOptions(api));
  const { aula } = useSearch({ strict: false }) as { aula?: string };
  const navigate = useNavigate();
  /** The lesson reached by the countdown: it starts playing by itself. */
  const [autoId, setAutoId] = useState<string>();
  const open = (id: string | undefined, auto = false) => {
    setAutoId(auto ? id : undefined);
    void navigate({ to: "/aprender", search: id === undefined ? {} : { aula: id } });
  };

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Aprender" />
        <div aria-busy="true">
          <SkeletonLines lines={6} label="Carregando aulas…" />
        </div>
      </>
    );
  }
  if (query.isError) {
    return (
      <>
        <PageHeader title="Aprender" />
        <Card>
          <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar as aulas" />
        </Card>
      </>
    );
  }

  const tracks = query.data.tracks;
  const track = tracks.find((item) => item.modules.some((module) => module.lessons.some((lesson) => lesson.id === aula)));
  if (track !== undefined && aula !== undefined) {
    const lessons = track.modules.flatMap((module) => module.lessons);
    const index = lessons.findIndex((lesson) => lesson.id === aula);
    const lesson = lessons[index]!;
    const module = track.modules.find((item) => item.lessons.some((entry) => entry.id === aula))!;
    return <LessonView key={lesson.id} lesson={lesson} track={track} module={module} next={lessons[index + 1]} autoPlay={autoId === lesson.id} onBack={() => open(undefined)} onOpen={open} />;
  }

  return (
    <>
      <PageHeader title="Aprender" />
      {tracks.length === 0 ? (
        <EmptyState title="Nenhuma aula disponível" />
      ) : tracks.length === 1 ? (
        <Summary track={tracks[0]!} onOpen={open} />
      ) : (
        <Tabs defaultValue={tracks[0]!.track}>
          <TabsList aria-label="Trilhas">
            {tracks.map((item) => (
              <TabsTrigger key={item.track} value={item.track}>
                {TRACK_LABEL[item.track]}
              </TabsTrigger>
            ))}
          </TabsList>
          {tracks.map((item) => (
            <TabsContent key={item.track} value={item.track}>
              <Summary track={item} onOpen={open} />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </>
  );
}

/** "Assistida": on a computer a green disc with a white check, elsewhere the outline mark. */
function WatchedMark({ size, label = "Assistida", className = "" }: { size: number; label?: string; className?: string }) {
  const wide = useWideScreen();
  if (!wide) return <CircleCheck size={size} strokeWidth={1.75} className={`shrink-0 text-ok ${className}`} aria-label={label} />;
  return (
    <span role="img" aria-label={label} style={{ width: size, height: size }} className={`inline-flex shrink-0 items-center justify-center rounded-full bg-ok text-white ${className}`}>
      <Check size={size - 8} strokeWidth={3} aria-hidden="true" />
    </span>
  );
}

function CompleteSeal() {
  return <StatusBadge tone="success">Concluído</StatusBadge>;
}

/** The modules of a track; on a computer, with "Seu progresso" held at the right while they scroll. */
function Summary({ track, onOpen }: { track: Track; onOpen: (id: string) => void }) {
  const wide = useWideScreen();
  if (!wide) return <Timeline track={track} onOpen={onOpen} />;
  return (
    <div className="grid grid-cols-3 items-start gap-4">
      <div className="col-span-2 min-w-0">
        <Timeline track={track} onOpen={onOpen} />
      </div>
      <ProgressCard track={track} onOpen={onOpen} />
    </div>
  );
}

function ProgressCard({ track, onOpen }: { track: Track; onOpen: (id: string) => void }) {
  const lessons = track.modules.flatMap((module) => module.lessons);
  const done = lessons.filter((lesson) => lesson.watched).length;
  const percent = Math.round((done / lessons.length) * 100);
  const pending = lessons.find((lesson) => !lesson.watched);
  return (
    <section aria-label="Seu progresso" className="sticky top-[calc(var(--sf-topbar-h)+1rem)]">
      <Card>
        <CardBody>
          <h2 className="m-0 text-xl font-semibold text-fg">Seu progresso</h2>
          <p className="m-0 mt-1 text-base text-fg-muted">
            {done} de {lessons.length} aulas
          </p>
          <div role="progressbar" aria-label="Progresso da trilha" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-ok" style={{ width: `${percent}%` }} />
          </div>
          <Button className="mt-4 w-full" variant="primary" onClick={() => onOpen((pending ?? lessons[0]!).id)}>
            {pending === undefined ? "Rever do início" : done === 0 ? "Começar" : "Continuar"}
          </Button>
          <ul className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
            {track.modules.map((module) => (
              <li key={module.id} className="flex items-center gap-2 text-base text-fg">
                <span className="min-w-0 flex-1">{module.title}</span>
                {module.lessons.every((lesson) => lesson.watched) ? <WatchedMark size={20} label="Concluído" /> : null}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </section>
  );
}

function Timeline({ track, onOpen }: { track: Track; onOpen: (id: string) => void }) {
  const wide = useWideScreen();
  return (
    <ol className="m-0 flex max-w-3xl list-none flex-col gap-4 p-0" aria-label={`Trilha ${TRACK_LABEL[track.track]}`}>
      {track.modules.map((module) => {
        const done = module.lessons.filter((lesson) => lesson.watched).length;
        const percent = Math.round((done / module.lessons.length) * 100);
        const total = module.lessons.reduce((sum, lesson) => sum + (lesson.durationMinutes ?? 0), 0);
        return (
          <li key={module.id}>
            <Card>
              <CardBody>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="m-0 text-xl font-semibold text-fg">{module.title}</h2>
                  <span className="flex items-center gap-2 text-base text-fg-muted">
                    {wide && done === module.lessons.length ? <CompleteSeal /> : <span>{done}/{module.lessons.length}</span>}
                    {total > 0 ? <span>· {total} min</span> : null}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`Progresso de ${module.title}`}
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3"
                >
                  <div className="h-full rounded-full bg-ok" style={{ width: `${percent}%` }} />
                </div>
                <ol className="m-0 mt-3 flex list-none flex-col gap-1 border-l-2 border-line p-0 pl-3">
                  {module.lessons.map((lesson) => (
                    <li key={lesson.id}>
                      <button type="button" onClick={() => onOpen(lesson.id)} className="flex w-full items-start gap-3 rounded-md px-2 py-2 text-left hover:bg-surface-3">
                        {lesson.watched ? (
                          <WatchedMark size={24} className="mt-0.5" />
                        ) : (
                          <CirclePlay size={24} strokeWidth={1.75} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden="true" />
                        )}
                        {lesson.video?.thumbnailVersion ? <LearnThumbnail lessonId={lesson.id} version={lesson.video.thumbnailVersion} fallback={null} /> : null}
                        <span className="min-w-0 flex-1">
                          <span className="block text-lg font-medium text-fg">{lesson.title}</span>
                          {lesson.summary === "" ? null : <span className="block text-base text-fg-muted">{lesson.summary}</span>}
                        </span>
                        {durationText(lesson.durationMinutes) === null ? null : <span className="shrink-0 text-base text-fg-muted">{durationText(lesson.durationMinutes)}</span>}
                      </button>
                    </li>
                  ))}
                </ol>
              </CardBody>
            </Card>
          </li>
        );
      })}
    </ol>
  );
}

/** Over the video when it ends: 3, 2, 1 and the next lesson, or the end of the track and back to the summary. */
function EndOverlay({ last, onDone, onCancel }: { last: boolean; onDone: () => void; onCancel: () => void }) {
  const [seconds, setSeconds] = useState(3);
  useEffect(() => {
    const timer = setTimeout(() => (seconds === 1 ? onDone() : setSeconds(seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [seconds, onDone]);
  return (
    <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-4 rounded-lg bg-black/75 text-white">
      <p className="m-0 text-2xl font-semibold">{last ? "Trilha concluída" : `Próxima aula em ${seconds}`}</p>
      {last ? null : (
        <Button variant="secondary" onClick={onCancel}>
          Cancelar
        </Button>
      )}
    </div>
  );
}

/** The lessons of the module being watched. */
function ModuleList({ module, current, onOpen }: { module: Module; current: string; onOpen: (id: string) => void }) {
  const done = module.lessons.filter((lesson) => lesson.watched).length;
  const percent = Math.round((done / module.lessons.length) * 100);
  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="m-0 text-xl font-semibold text-fg">{module.title}</h2>
          <span className="text-base text-fg-muted">
            {done} de {module.lessons.length}
          </span>
        </div>
        <div role="progressbar" aria-label={`Progresso de ${module.title}`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-ok" style={{ width: `${percent}%` }} />
        </div>
        <LessonRows lessons={module.lessons} current={current} onOpen={onOpen} />
      </CardBody>
    </Card>
  );
}

function LessonRows({ lessons, current, onOpen }: { lessons: Module["lessons"]; current: string; onOpen: (id: string) => void }) {
  return (
    <ol className="m-0 mt-3 flex list-none flex-col gap-1 p-0">
      {lessons.map((lesson) => (
        <li key={lesson.id}>
          <button
            type="button"
            onClick={() => onOpen(lesson.id)}
            aria-current={lesson.id === current ? "true" : undefined}
            className={`flex w-full items-center gap-3 rounded-md px-2 py-2 text-left ${lesson.id === current ? "bg-surface-3 font-semibold" : "hover:bg-surface-3"}`}
          >
            {lesson.watched ? (
              <WatchedMark size={22} />
            ) : (
              <CirclePlay size={22} strokeWidth={1.75} className="shrink-0 text-fg-muted" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 text-base text-fg">{lesson.title}</span>
            {durationText(lesson.durationMinutes) === null ? null : <span className="shrink-0 text-base text-fg-muted">{durationText(lesson.durationMinutes)}</span>}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The whole track, one section per module: the one being watched comes open, the others closed. */
function TrackList({ track, current, currentModule, onOpen }: { track: Track; current: string; currentModule: string; onOpen: (id: string) => void }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set([currentModule]));
  const toggle = (id: string) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    setOpened(next);
  };
  return (
    <Card>
      <CardBody>
        <div className="flex flex-col divide-y divide-line">
          {track.modules.map((module) => {
            const expanded = opened.has(module.id);
            return (
              <section key={module.id} className="py-2">
                <h2 className="m-0">
                  <button type="button" aria-expanded={expanded} onClick={() => toggle(module.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-surface-3">
                    <ChevronDown size={20} strokeWidth={1.75} aria-hidden="true" className={`shrink-0 text-fg-muted ${expanded ? "" : "-rotate-90"}`} />
                    <span className="min-w-0 flex-1 text-lg font-semibold text-fg">{module.title}</span>
                    {module.lessons.every((lesson) => lesson.watched) ? (
                      <CompleteSeal />
                    ) : (
                      <span className="shrink-0 text-base text-fg-muted">
                        {module.lessons.filter((lesson) => lesson.watched).length} de {module.lessons.length}
                      </span>
                    )}
                  </button>
                </h2>
                {expanded ? <LessonRows lessons={module.lessons} current={current} onOpen={onOpen} /> : null}
              </section>
            );
          })}
        </div>
      </CardBody>
    </Card>
  );
}

interface LessonViewProps {
  lesson: Lesson;
  track: Track;
  module: Module;
  /** Next of the track, the first of the next module after the last of one; `undefined` at the end of the track. */
  next: Lesson | undefined;
  autoPlay: boolean;
  onBack: () => void;
  onOpen: (id: string, auto?: boolean) => void;
}

function LessonView({ lesson, track, module, next, autoPlay, onBack, onOpen }: LessonViewProps) {
  const api = useApi();
  const wide = useWideScreen();
  const queryClient = useQueryClient();
  const [ended, setEnded] = useState(false);
  const mark = useMutation({
    mutationFn: (watched: boolean) => setLessonWatched(api, lesson.id, watched),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: learnKeys.tracks }),
    // The reason stays on screen instead of going on to the next lesson.
    onError: () => setEnded(false),
  });
  const finish = () => {
    if (!lesson.watched) mark.mutate(true);
    setEnded(true);
  };
  // The countdown must not restart when this screen is drawn again.
  const goOn = useRef(() => {});
  useEffect(() => {
    goOn.current = () => (next === undefined ? onBack() : onOpen(next.id, true));
  });
  const done = useCallback(() => goOn.current(), []);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button variant="ghost" leftIcon={<ArrowLeft size={18} aria-hidden="true" />} onClick={onBack}>
          Sumário
        </Button>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
          {lesson.video ? (
            <LearnVideoPlayer
              lessonId={lesson.id}
              title={lesson.title}
              video={lesson.video}
              autoPlay={autoPlay}
              onEnded={finish}
              onPlay={() => setEnded(false)}
              overlay={ended ? <EndOverlay last={next === undefined} onDone={done} onCancel={() => setEnded(false)} /> : null}
            />
          ) : lesson.videoId === null ? null : (
            <div className="aspect-video w-full overflow-hidden rounded-lg bg-surface-3">
              <iframe
                src={youtubeEmbedUrl(lesson.videoId)}
                title={lesson.title}
                className="size-full border-0"
                referrerPolicy="strict-origin-when-cross-origin"
                allow="encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </div>
          )}
          <h1 className="m-0 text-2xl font-semibold text-fg">{lesson.title}</h1>
          {lesson.summary === "" ? null : <p className="m-0 text-lg text-fg">{lesson.summary}</p>}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={lesson.watched ? "secondary" : "primary"}
              loading={mark.isPending}
              aria-pressed={lesson.watched}
              leftIcon={<CircleCheck size={18} aria-hidden="true" />}
              onClick={() => mark.mutate(!lesson.watched)}
            >
              {lesson.watched ? "Assistida" : "Marcar como assistida"}
            </Button>
            {next === undefined ? null : (
              <Button variant="secondary" rightIcon={<ArrowRight size={18} aria-hidden="true" />} onClick={() => onOpen(next.id)}>
                Próxima aula
              </Button>
            )}
          </div>
        </div>
        {wide ? (
          <TrackList track={track} current={lesson.id} currentModule={module.id} onOpen={onOpen} />
        ) : (
          <ModuleList module={module} current={lesson.id} onOpen={onOpen} />
        )}
      </div>
      <ActionErrorPopup error={mark.error} title="Não foi possível marcar a aula" onClose={() => mark.reset()} />
    </div>
  );
}
