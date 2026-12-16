import { Button, Card, CardBody, EmptyState, PageHeader, SkeletonLines, Tabs, TabsContent, TabsList, TabsTrigger } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, CircleCheck, CirclePlay } from "lucide-react";
import type { ApiSchema } from "@salesforce/contracts/client";
import { ActionErrorPopup } from "../components/error-popup";
import { LearnThumbnail, LearnVideoPlayer } from "../components/learn-media";
import { QueryError } from "../components/query-error";
import { useApi } from "../lib/app-context";
import { learnKeys, learnTracksQueryOptions, setLessonWatched, TRACK_LABEL, youtubeEmbedUrl } from "../lib/learn";

type Track = ApiSchema<"LearnTracks">["tracks"][number];
type Lesson = Track["modules"][number]["lessons"][number];

const durationText = (minutes: number | null) => (minutes === null ? null : `${minutes} min`);

export function LearnPage() {
  const api = useApi();
  const query = useQuery(learnTracksQueryOptions(api));
  const { aula } = useSearch({ strict: false }) as { aula?: string };
  const navigate = useNavigate();
  const open = (id: string | undefined) => void navigate({ to: "/aprender", search: id === undefined ? {} : { aula: id } });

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
    return <LessonView key={lesson.id} lesson={lesson} next={lessons[index + 1]} onBack={() => open(undefined)} onOpen={open} />;
  }

  return (
    <>
      <PageHeader title="Aprender" />
      {tracks.length === 0 ? (
        <EmptyState title="Nenhuma aula disponível" />
      ) : tracks.length === 1 ? (
        <Timeline track={tracks[0]!} onOpen={open} />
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
              <Timeline track={item} onOpen={open} />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </>
  );
}

function Timeline({ track, onOpen }: { track: Track; onOpen: (id: string) => void }) {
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
                  <span className="text-base text-fg-muted">
                    {done}/{module.lessons.length}
                    {total > 0 ? ` · ${total} min` : ""}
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
                  <div className="h-full rounded-full bg-success" style={{ width: `${percent}%` }} />
                </div>
                <ol className="m-0 mt-3 flex list-none flex-col gap-1 border-l-2 border-line p-0 pl-3">
                  {module.lessons.map((lesson) => (
                    <li key={lesson.id}>
                      <button type="button" onClick={() => onOpen(lesson.id)} className="flex w-full items-start gap-3 rounded-md px-2 py-2 text-left hover:bg-surface-3">
                        {lesson.watched ? (
                          <CircleCheck size={24} strokeWidth={1.75} className="mt-0.5 shrink-0 text-success" aria-label="Assistida" />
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

function LessonView({ lesson, next, onBack, onOpen }: { lesson: Lesson; next: Lesson | undefined; onBack: () => void; onOpen: (id: string) => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const mark = useMutation({
    mutationFn: (watched: boolean) => setLessonWatched(api, lesson.id, watched),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: learnKeys.tracks }),
  });
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <div>
        <Button variant="ghost" leftIcon={<ArrowLeft size={18} aria-hidden="true" />} onClick={onBack}>
          Sumário
        </Button>
      </div>
      <h1 className="m-0 text-2xl font-semibold text-fg">{lesson.title}</h1>
      {lesson.video ? (
        <LearnVideoPlayer lessonId={lesson.id} title={lesson.title} video={lesson.video} />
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
      <ActionErrorPopup error={mark.error} title="Não foi possível marcar a aula" onClose={() => mark.reset()} />
    </div>
  );
}
