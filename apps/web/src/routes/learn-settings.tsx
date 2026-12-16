import { Button, Card, CardBody, Dialog, DialogContent, EmptyState, FormField, Input, Select, SkeletonLines } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2, Video } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import type { ApiSchema } from "@salesforce/contracts/client";
import { ActionErrorPopup } from "../components/error-popup";
import { QueryError } from "../components/query-error";
import { useApi } from "../lib/app-context";
import {
  createLearnLesson,
  createLearnModule,
  deleteLearnLesson,
  deleteLearnModule,
  learnContentQueryOptions,
  learnKeys,
  moveLearnLesson,
  moveLearnModule,
  TRACK_LABEL,
  updateLearnLesson,
  updateLearnModule,
} from "../lib/learn";

type Content = ApiSchema<"LearnContent">;
type Module = Content["modules"][number];
type Lesson = Module["lessons"][number];
type Editing = { kind: "module"; module?: Module } | { kind: "lesson"; module: Module; lesson?: Lesson };
type Removing = { kind: "module"; module: Module } | { kind: "lesson"; lesson: Lesson };

/** Parâmetros > Aprender: modules and lessons of the training tracks. The server enforces who may edit. */
export function LearnSettingsPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery(learnContentQueryOptions(api));
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<Removing | null>(null);
  // Every write answers the whole content.
  const change = useMutation({
    mutationFn: (write: () => Promise<Content>) => write(),
    onSuccess: (content) => {
      queryClient.setQueryData(learnKeys.content, content);
      void queryClient.invalidateQueries({ queryKey: learnKeys.tracks });
      setEditing(null);
      setRemoving(null);
    },
  });
  const run = (write: () => Promise<Content>) => change.mutate(write);

  if (query.isPending) {
    return (
      <div aria-busy="true">
        <SkeletonLines lines={5} label="Carregando aulas…" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar as aulas" />
      </Card>
    );
  }

  const modules = query.data.modules;
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <div>
        <Button variant="primary" leftIcon={<Plus size={18} aria-hidden="true" />} onClick={() => setEditing({ kind: "module" })}>
          Novo módulo
        </Button>
      </div>
      {modules.length === 0 ? <EmptyState title="Nenhum módulo cadastrado" /> : null}
      {(["seller", "manager"] as const).map((track) => {
        const list = modules.filter((module) => module.track === track);
        if (list.length === 0) return null;
        return (
          <section key={track} aria-label={TRACK_LABEL[track]} className="flex flex-col gap-3">
            <h2 className="m-0 text-xl font-semibold text-fg">{TRACK_LABEL[track]}</h2>
            {list.map((module, moduleIndex) => (
              <Card key={module.id}>
                <CardBody>
                  <Row
                    name={module.title}
                    title={<h3 className="m-0 text-lg font-semibold text-fg">{module.title}</h3>}
                    first={moduleIndex === 0}
                    last={moduleIndex === list.length - 1}
                    onMove={(direction) => run(() => moveLearnModule(api, module.id, direction))}
                    onEdit={() => setEditing({ kind: "module", module })}
                    onRemove={() => setRemoving({ kind: "module", module })}
                  />
                  <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                    {module.lessons.map((lesson, index) => (
                      <li key={lesson.id} className="border-t border-line pt-1">
                        <Row
                          name={lesson.title}
                          title={
                            <span className="block">
                              <span className="block text-base text-fg">{lesson.title}</span>
                              {lesson.hasVideo ? (
                                <span className="flex items-center gap-1 text-sm text-fg-muted">
                                  <Video size={16} aria-hidden="true" />
                                  Vídeo no servidor
                                </span>
                              ) : (
                                <span className="block text-sm text-fg-muted">{lesson.videoId === null ? "Sem link" : `youtu.be/${lesson.videoId}`}</span>
                              )}
                            </span>
                          }
                          first={index === 0}
                          last={index === module.lessons.length - 1}
                          onMove={(direction) => run(() => moveLearnLesson(api, lesson.id, direction))}
                          onEdit={() => setEditing({ kind: "lesson", module, lesson })}
                          onRemove={() => setRemoving({ kind: "lesson", lesson })}
                        />
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2">
                    <Button variant="ghost" aria-label={`Nova aula em ${module.title}`} leftIcon={<Plus size={16} aria-hidden="true" />} onClick={() => setEditing({ kind: "lesson", module })}>
                      Nova aula
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ))}
          </section>
        );
      })}

      {editing?.kind === "module" ? (
        <ModuleDialog
          module={editing.module}
          saving={change.isPending}
          onClose={() => setEditing(null)}
          onSave={(body) => run(() => (editing.module === undefined ? createLearnModule(api, body) : updateLearnModule(api, editing.module.id, body)))}
        />
      ) : null}
      {editing?.kind === "lesson" ? (
        <LessonDialog
          lesson={editing.lesson}
          saving={change.isPending}
          onClose={() => setEditing(null)}
          onSave={(body) => run(() => (editing.lesson === undefined ? createLearnLesson(api, editing.module.id, body) : updateLearnLesson(api, editing.lesson.id, body)))}
        />
      ) : null}
      {removing === null ? null : (
        <Dialog open onOpenChange={(open) => (open ? undefined : setRemoving(null))}>
          <DialogContent
            title={removing.kind === "module" ? "Excluir módulo?" : "Excluir aula?"}
            footer={
              <>
                <Button variant="secondary" onClick={() => setRemoving(null)}>
                  Voltar
                </Button>
                <Button
                  variant="danger"
                  loading={change.isPending}
                  onClick={() => run(() => (removing.kind === "module" ? deleteLearnModule(api, removing.module.id) : deleteLearnLesson(api, removing.lesson.id)))}
                >
                  Excluir
                </Button>
              </>
            }
          >
            <p className="m-0 text-base text-fg">{removing.kind === "module" ? removing.module.title : removing.lesson.title}</p>
          </DialogContent>
        </Dialog>
      )}
      <ActionErrorPopup error={change.error} title="Não foi possível salvar" onClose={() => change.reset()} />
    </div>
  );
}

function Row({
  name,
  title,
  first,
  last,
  onMove,
  onEdit,
  onRemove,
}: {
  name: string;
  title: ReactNode;
  first: boolean;
  last: boolean;
  onMove: (direction: "up" | "down") => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const icon = { size: 18, "aria-hidden": true } as const;
  return (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1 break-words">{title}</div>
      <Button variant="ghost" aria-label={`Subir ${name}`} disabled={first} onClick={() => onMove("up")}>
        <ChevronUp {...icon} />
      </Button>
      <Button variant="ghost" aria-label={`Descer ${name}`} disabled={last} onClick={() => onMove("down")}>
        <ChevronDown {...icon} />
      </Button>
      <Button variant="ghost" aria-label={`Editar ${name}`} onClick={onEdit}>
        <Pencil {...icon} />
      </Button>
      <Button variant="ghost" aria-label={`Excluir ${name}`} onClick={onRemove}>
        <Trash2 {...icon} />
      </Button>
    </div>
  );
}

function ModuleDialog({ module, saving, onClose, onSave }: { module: Module | undefined; saving: boolean; onClose: () => void; onSave: (body: { track: Module["track"]; title: string }) => void }) {
  const [title, setTitle] = useState(module?.title ?? "");
  const [track, setTrack] = useState<Module["track"]>(module?.track ?? "seller");
  const [showProblems, setShowProblems] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setShowProblems(true);
    if (title.trim() === "" || saving) return;
    onSave({ track, title: title.trim() });
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={module === undefined ? "Novo módulo" : "Editar módulo"}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          <FormField label="Título" required error={showProblems && title.trim() === "" ? "Informe o título." : undefined}>
            <Input size="md" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
          </FormField>
          <FormField label="Trilha" required>
            <Select size="md" value={track} onChange={(event) => setTrack(event.target.value as Module["track"])}>
              <option value="seller">{TRACK_LABEL.seller}</option>
              <option value="manager">{TRACK_LABEL.manager}</option>
            </Select>
          </FormField>
          <div>
            <Button type="submit" variant="primary" loading={saving}>
              Salvar
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LessonDialog({
  lesson,
  saving,
  onClose,
  onSave,
}: {
  lesson: Lesson | undefined;
  saving: boolean;
  onClose: () => void;
  onSave: (body: { title: string; summary: string; durationMinutes: number | null; youtubeUrl?: string | null }) => void;
}) {
  const [title, setTitle] = useState(lesson?.title ?? "");
  const [summary, setSummary] = useState(lesson?.summary ?? "");
  const [duration, setDuration] = useState(lesson?.durationMinutes == null ? "" : String(lesson.durationMinutes));
  const [url, setUrl] = useState(lesson?.videoId == null ? "" : `https://youtu.be/${lesson.videoId}`);
  const [showProblems, setShowProblems] = useState(false);
  const minutes = duration.trim() === "" ? null : /^\d{1,3}$/.test(duration.trim()) ? Number(duration.trim()) : Number.NaN;
  const minutesOk = minutes === null || (minutes >= 1 && minutes <= 600);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setShowProblems(true);
    if (title.trim() === "" || !minutesOk || saving) return;
    // A lesson with a server video has no link field: omitting it keeps what is stored.
    onSave({ title: title.trim(), summary: summary.trim(), durationMinutes: minutes, ...(lesson?.hasVideo ? {} : { youtubeUrl: url.trim() === "" ? null : url.trim() }) });
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={lesson === undefined ? "Nova aula" : "Editar aula"}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          <FormField label="Título" required error={showProblems && title.trim() === "" ? "Informe o título." : undefined}>
            <Input size="md" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
          </FormField>
          <FormField label="Resumo">
            <Input size="md" maxLength={300} value={summary} onChange={(event) => setSummary(event.target.value)} />
          </FormField>
          <FormField label="Duração (min)" error={showProblems && !minutesOk ? "Informe de 1 a 600." : undefined}>
            <Input size="md" inputMode="numeric" value={duration} onChange={(event) => setDuration(event.target.value)} />
          </FormField>
          {lesson?.hasVideo ? null : (
            <FormField label="Link do YouTube">
              <Input size="md" inputMode="url" maxLength={200} value={url} onChange={(event) => setUrl(event.target.value)} />
            </FormField>
          )}
          <div>
            <Button type="submit" variant="primary" loading={saving}>
              Salvar
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
