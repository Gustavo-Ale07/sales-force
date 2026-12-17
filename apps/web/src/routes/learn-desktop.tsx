import { Badge, Button, Card, CardBody, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from "@salesforce/ui";
import type { ApiSchema } from "@salesforce/contracts/client";
import { BookOpen, Check, ChevronDown, Clock, Lightbulb, Medal, Play } from "lucide-react";
import { useRef, useState } from "react";
import { LearnThumbnail } from "../components/learn-media";
import { TRACK_LABEL } from "../lib/learn";

/** "Aprender" on a computer (approved layout, owner 2026-12-16). Phones keep the screen of `learn.tsx`. */

type Track = ApiSchema<"LearnTracks">["tracks"][number];
type Module = Track["modules"][number];
type Lesson = Module["lessons"][number];
type Open = (id: string) => void;

const TIPS = [
  "Ao terminar um vídeo, a próxima aula abre sozinha.",
  "No app, as aulas baixadas tocam sem internet.",
  "Toque em uma aula do sumário para revê-la quando quiser.",
  "Se preferir, marque ou desmarque uma aula no botão “Assistida”.",
];

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const minutesOf = (lessons: readonly Lesson[]) => lessons.reduce((sum, lesson) => sum + (lesson.durationMinutes ?? 0), 0);
const watchedOf = (lessons: readonly Lesson[]) => lessons.filter((lesson) => lesson.watched).length;
const percentOf = (done: number, total: number) => (total === 0 ? 0 : Math.round((done / total) * 100));

/** "Módulo 01 - Primeiros passos" is number 1, "Primeiros passos"; a title without a number takes its place in the list. */
function moduleName(module: Module, index: number): { number: number; name: string } {
  const match = /^Módulo\s+(\d+)\s*[-–]\s*(.+)$/i.exec(module.title);
  return match === null ? { number: index, name: module.title } : { number: Number(match[1]), name: match[2]! };
}

/** An unnumbered first module ("Comece aqui") goes by its name alone: there is no "Módulo 0". */
const moduleLabel = ({ number, name }: { number: number; name: string }) => (number === 0 ? name : `Módulo ${number}`);

function Bar({ label, done, total, className = "" }: { label: string; done: number; total: number; className?: string }) {
  const percent = percentOf(done, total);
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className={`h-1.5 overflow-hidden rounded-full bg-surface-3 ${className}`}>
      <div className="h-full rounded-full bg-ok" style={{ width: `${percent}%` }} />
    </div>
  );
}

function Thumb({ lesson, className }: { lesson: Lesson; className: string }) {
  return lesson.video?.thumbnailVersion ? <LearnThumbnail lessonId={lesson.id} version={lesson.video.thumbnailVersion} className={className} fallback={<span className={`shrink-0 bg-surface-3 ${className}`} />} /> : null;
}

export function LearnDesktop({ tracks, tab, onTab, onOpen }: { tracks: readonly Track[]; tab: Track["track"] | undefined; onTab: (track: Track["track"]) => void; onOpen: Open }) {
  const active = tracks.find((track) => track.track === tab) ?? tracks[0]!;
  const lessons = active.modules.flatMap((module) => module.lessons);
  const done = watchedOf(lessons);
  return (
    <>
      <PageHeader
        title="Aprender"
        actions={
          <div className="w-64 text-right">
            <p className="m-0 text-sm font-semibold text-fg">Trilha {TRACK_LABEL[active.track]}</p>
            <p className="m-0 text-sm text-fg-muted">
              {percentOf(done, lessons.length)}% · {done} de {plural(lessons.length, "aula", "aulas")}
            </p>
            <Bar label="Progresso da trilha" done={done} total={lessons.length} className="mt-1" />
          </div>
        }
      />
      <Tabs value={active.track} onValueChange={(value) => onTab(value as Track["track"])}>
        <TabsList aria-label="Trilhas">
          {tracks.map((track) => (
            <TabsTrigger key={track.track} value={track.track}>
              {TRACK_LABEL[track.track]}
              <Badge shape="pill">{track.modules.reduce((sum, module) => sum + module.lessons.length, 0)}</Badge>
            </TabsTrigger>
          ))}
        </TabsList>
        {tracks.map((track) => (
          <TabsContent key={track.track} value={track.track}>
            <TrackHome track={track} onOpen={onOpen} />
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}

function TrackHome({ track, onOpen }: { track: Track; onOpen: Open }) {
  const lessons = track.modules.flatMap((module) => module.lessons);
  const pending = lessons.find((lesson) => !lesson.watched);
  const current = pending === undefined ? undefined : track.modules.find((module) => module.lessons.includes(pending));
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(current === undefined ? [] : [current.id]));
  const rows = useRef(new Map<string, HTMLElement>());
  const toggle = (id: string) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    setOpened(next);
  };
  const show = (id: string) => {
    setOpened(new Set(opened).add(id));
    rows.current.get(id)?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };
  const total = minutesOf(lessons);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-6">
      <div className="flex min-w-0 flex-col gap-4">
        <ContinueCard track={track} onOpen={onOpen} onShowModule={show} />
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="m-0 text-lg font-semibold text-fg">Conteúdo da trilha</h2>
          <span className="text-sm text-fg-muted">
            {plural(track.modules.length, "módulo", "módulos")} · {plural(lessons.length, "aula", "aulas")}
            {total > 0 ? ` · ${total} min` : ""}
          </span>
        </div>
        <Card>
          <ol className="m-0 list-none divide-y divide-line p-0" aria-label={`Trilha ${TRACK_LABEL[track.track]}`}>
            {track.modules.map((module, index) => (
              <li
                key={module.id}
                ref={(element) => {
                  if (element === null) rows.current.delete(module.id);
                  else rows.current.set(module.id, element);
                }}
              >
                <ModuleRow module={module} index={index} current={module === current} expanded={opened.has(module.id)} nextId={pending?.id} onToggle={() => toggle(module.id)} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        </Card>
      </div>
      <Aside track={track} />
    </div>
  );
}

/** The next lesson not watched; with the whole track watched, the way back to the first one. */
function ContinueCard({ track, onOpen, onShowModule }: { track: Track; onOpen: Open; onShowModule: (id: string) => void }) {
  const lessons = track.modules.flatMap((module) => module.lessons);
  const pending = lessons.find((lesson) => !lesson.watched);
  const lesson = pending ?? lessons[0]!;
  const index = track.modules.findIndex((module) => module.lessons.includes(lesson));
  const module = track.modules[index]!;
  const { number, name } = moduleName(module, index);
  const following = pending === undefined ? undefined : lessons[lessons.indexOf(lesson) + 1];
  const followingModule = following === undefined ? undefined : track.modules.find((item) => item.lessons.includes(following));
  const starting = watchedOf(lessons) === 0;
  const label = pending === undefined ? "Trilha concluída" : starting ? "Comece por aqui" : "Continue de onde parou";
  return (
    <section aria-label={label}>
      <Card>
        <CardBody>
          <div className="flex items-start gap-5">
            {lesson.video?.thumbnailVersion ? (
              <button type="button" aria-label={`Abrir ${lesson.title}`} onClick={() => onOpen(lesson.id)} className="relative aspect-video w-[330px] shrink-0 overflow-hidden rounded-lg bg-surface-3">
                <Thumb lesson={lesson} className="absolute inset-0 size-full object-cover" />
                <span className="absolute inset-0 m-auto flex size-14 items-center justify-center rounded-full bg-white/95 text-sidebar shadow-2">
                  <Play size={26} strokeWidth={2} fill="currentColor" aria-hidden="true" />
                </span>
              </button>
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
              <p className="m-0 text-xs font-bold uppercase tracking-wide text-cta-text">{label}</p>
              <h2 className="m-0 text-xl font-semibold text-fg">{lesson.title}</h2>
              {lesson.summary === "" ? null : <p className="m-0 text-sm text-fg-muted">{lesson.summary}</p>}
              <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-fg-muted">
                <span className="flex items-center gap-1.5">
                  <BookOpen size={16} strokeWidth={1.75} aria-hidden="true" />
                  {number === 0 ? name : `Módulo ${number} · ${name}`}
                </span>
                {lesson.durationMinutes === null ? null : (
                  <span className="flex items-center gap-1.5">
                    <Clock size={16} strokeWidth={1.75} aria-hidden="true" />
                    {lesson.durationMinutes} min
                  </span>
                )}
              </p>
              <div className="mt-1 flex items-center gap-4">
                <Button variant="primary" leftIcon={<Play size={16} aria-hidden="true" />} onClick={() => onOpen(lesson.id)}>
                  {pending === undefined ? "Rever do início" : starting ? "Começar" : "Continuar aula"}
                </Button>
                <button type="button" onClick={() => onShowModule(module.id)} className="text-sm font-semibold text-accent-text underline-offset-2 hover:underline">
                  Ver módulo
                </button>
              </div>
            </div>
          </div>
          {following === undefined ? null : (
            <div className="mt-4 border-t border-line pt-3">
              <p className="m-0 text-xs font-bold uppercase tracking-wide text-fg-muted">A seguir</p>
              <button type="button" onClick={() => onOpen(following.id)} className="mt-2 flex w-full items-center gap-3 rounded-md p-1 text-left hover:bg-surface-3">
                <Thumb lesson={following} className="h-[45px] w-20 rounded object-cover" />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-fg">{following.title}</span>
                  <span className="block text-sm text-fg-muted">
                    Aula {followingModule!.lessons.indexOf(following) + 1}
                    {following.durationMinutes === null ? "" : ` · ${following.durationMinutes} min`}
                  </span>
                </span>
              </button>
            </div>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

interface ModuleRowProps {
  module: Module;
  index: number;
  current: boolean;
  expanded: boolean;
  nextId: string | undefined;
  onToggle: () => void;
  onOpen: Open;
}

function ModuleRow({ module, index, current, expanded, nextId, onToggle, onOpen }: ModuleRowProps) {
  const { number, name } = moduleName(module, index);
  const done = watchedOf(module.lessons);
  const complete = done === module.lessons.length;
  const [status, statusClass] = complete ? ["Concluído", "text-ok"] : done > 0 ? ["Em andamento", "text-cta-text"] : ["Não iniciado", "text-fg-muted"];
  return (
    <>
      <button type="button" aria-expanded={expanded} onClick={onToggle} className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-surface-2">
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${complete ? "bg-ok text-white" : current ? "bg-sidebar text-white" : "bg-data-track text-accent-text"}`}>
          {complete ? <Check size={18} strokeWidth={3} aria-hidden="true" /> : number === 0 ? <Play size={16} fill="currentColor" aria-hidden="true" /> : number}
        </span>
        <span className="min-w-0 flex-1 text-base font-semibold text-fg">{name}</span>
        <span className="w-40 shrink-0">
          <Bar label={`Progresso de ${module.title}`} done={done} total={module.lessons.length} />
          <span className="mt-1 block text-xs text-fg-muted">
            {done} de {plural(module.lessons.length, "aula", "aulas")}
          </span>
        </span>
        <span className={`w-28 shrink-0 text-sm font-semibold ${statusClass}`}>{status}</span>
        <ChevronDown size={20} strokeWidth={1.75} aria-hidden="true" className={`shrink-0 text-fg-muted ${expanded ? "" : "-rotate-90"}`} />
      </button>
      {expanded ? (
        <ol className="m-0 list-none border-t border-line bg-surface-2 p-2">
          {module.lessons.map((lesson, position) => {
            const next = lesson.id === nextId;
            return (
              <li key={lesson.id}>
                <button type="button" aria-current={next ? "true" : undefined} onClick={() => onOpen(lesson.id)} className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-surface-3">
                  {lesson.watched ? (
                    <span role="img" aria-label="Assistida" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ok text-white">
                      <Check size={14} strokeWidth={3} aria-hidden="true" />
                    </span>
                  ) : (
                    <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${next ? "border-[3px] border-cta" : "border border-line-strong text-fg-muted"}`}>
                      {next ? "" : position + 1}
                    </span>
                  )}
                  <Thumb lesson={lesson} className="h-9 w-16 rounded object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm font-semibold ${next ? "text-cta-text" : "text-fg"}`}>{lesson.title}</span>
                    {lesson.summary === "" ? null : <span className="block truncate text-sm text-fg-muted">{lesson.summary}</span>}
                  </span>
                  {lesson.durationMinutes === null ? null : <span className="shrink-0 text-sm text-fg-muted">{lesson.durationMinutes} min</span>}
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
    </>
  );
}

function Aside({ track }: { track: Track }) {
  const [tip] = useState(() => TIPS[Math.floor(Math.random() * TIPS.length)]!);
  const lessons = track.modules.flatMap((module) => module.lessons);
  const done = watchedOf(lessons);
  const percent = percentOf(done, lessons.length);
  const remaining = lessons.filter((lesson) => !lesson.watched);
  const minutes = minutesOf(remaining);
  const complete = track.modules.filter((module) => watchedOf(module.lessons) === module.lessons.length).length;
  const index = track.modules.findIndex((module) => watchedOf(module.lessons) < module.lessons.length);
  const current = index === -1 ? undefined : track.modules[index]!;
  const after = index === -1 ? undefined : track.modules.slice(index + 1).find((module) => watchedOf(module.lessons) < module.lessons.length);
  return (
    <aside className="sticky top-[calc(var(--sf-topbar-h)+1rem)] flex flex-col gap-4">
      <section aria-label="Seu progresso">
        <Card>
          <CardBody>
            <h2 className="m-0 text-lg font-semibold text-fg">Seu progresso</h2>
            <div className="mt-3 flex items-center gap-4">
              <div className="flex size-20 shrink-0 items-center justify-center rounded-full" style={{ background: `conic-gradient(var(--sf-ok) ${percent * 3.6}deg, var(--sf-surface-3) 0)` }}>
                <span className="flex size-16 items-center justify-center rounded-full bg-surface text-base font-bold text-fg">{percent}%</span>
              </div>
              <p className="m-0 text-sm text-fg-muted">
                {remaining.length === 0
                  ? `Trilha ${TRACK_LABEL[track.track]} concluída.`
                  : `${remaining.length === 1 ? "Falta" : "Faltam"} ${plural(remaining.length, "aula", "aulas")}${minutes > 0 ? `, cerca de ${plural(minutes, "minuto", "minutos")},` : ""} para concluir a trilha ${TRACK_LABEL[track.track]}.`}
              </p>
            </div>
            <dl className="m-0 mt-4 grid grid-cols-2 gap-2">
              <div className="flex flex-col-reverse justify-end rounded-md bg-surface-2 p-3">
                <dt className="text-xs text-fg-muted">aulas assistidas</dt>
                <dd className="m-0 text-lg font-bold text-fg">{done}</dd>
              </div>
              <div className="flex flex-col-reverse justify-end rounded-md bg-surface-2 p-3">
                <dt className="text-xs text-fg-muted">módulos concluídos</dt>
                <dd className="m-0 text-lg font-bold text-fg">
                  {complete} de {track.modules.length}
                </dd>
              </div>
            </dl>
          </CardBody>
        </Card>
      </section>
      <Card>
        <CardBody>
          {current === undefined ? null : (
            <div className="mb-3 border-b border-line pb-3">
              <h2 className="m-0 flex items-center gap-2 text-base font-semibold text-fg">
                <Medal size={18} strokeWidth={1.75} aria-hidden="true" className="text-accent-text" />
                Próxima etapa
              </h2>
              <p className="m-0 mt-1 text-sm text-fg-muted">
                Conclua o {moduleLabel(moduleName(current, index))} para{" "}
                {after === undefined ? "concluir a trilha" : `seguir para ${moduleName(after, track.modules.indexOf(after)).name}`}.
              </p>
              <Bar label={`Progresso do ${moduleLabel(moduleName(current, index))}`} done={watchedOf(current.lessons)} total={current.lessons.length} className="mt-2" />
            </div>
          )}
          <h2 className="m-0 flex items-center gap-2 text-base font-semibold text-fg">
            <Lightbulb size={18} strokeWidth={1.75} aria-hidden="true" className="text-accent-text" />
            Dica
          </h2>
          <p className="m-0 mt-1 text-sm text-fg-muted">{tip}</p>
        </CardBody>
      </Card>
    </aside>
  );
}
