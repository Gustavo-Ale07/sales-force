import { Button, ChartTipCard, LoadingPanel, type TipContent } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";

/** Heat scale, class 0 (no sale) to 5 (most). */
export const HEAT_COLORS = ["#ECECE9", "#D5DBF4", "#B3BEEC", "#8795DE", "#5060C2", "#1E2B8F"] as const;
export const heatColor = (heat: number): string => HEAT_COLORS[heat] ?? HEAT_COLORS[0];
/** The two darkest classes need light text. */
export const heatText = (heat: number): string => (heat >= 4 ? "#FFFFFF" : "#1D1D1B");

export function HeatLegend() {
  const swatch = (heat: number) => (
    <i key={heat} aria-hidden="true" className="inline-block h-3 w-3 rounded-[3px]" style={{ background: heatColor(heat) }} />
  );
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm text-fg-faint">
      <span className="inline-flex items-center gap-1.5">
        {swatch(0)}
        Sem venda
      </span>
      <span className="inline-flex items-center gap-1">
        Menos
        {[1, 2, 3, 4, 5].map(swatch)}
        Mais
      </span>
    </div>
  );
}

interface Outline {
  w: number;
  h: number;
  areas: { id: string; d: string; x: number; y: number }[];
}

async function loadOutline(file: string): Promise<Outline> {
  const response = await fetch(`${import.meta.env.BASE_URL}mapas/${file}.json`);
  if (!response.ok) throw new Error(`map ${response.status}`);
  const outline = (await response.json()) as Outline;
  if (!Array.isArray(outline.areas)) throw new Error("map format");
  return outline;
}

/** IBGE outlines are static files, loaded when the level is first opened. */
export const useOutline = (file: string) =>
  useQuery({ queryKey: ["map-outline", file] as const, queryFn: () => loadOutline(file), staleTime: Infinity, gcTime: Infinity });

export interface MapShape {
  /** Area of the data that this outline stands for; null = nothing to open. */
  key: string | null;
  name: string | null;
  value: string;
  heat: number;
  /** Written on the map when there is room. */
  label: string | null;
}

const SIZE = 560;
const MAX_LABELS = 27;

/** Labels of the largest areas that do not overlap. */
function placeLabels(outline: Outline, shapes: Map<string, MapShape>, limit: number) {
  const scale = Math.min(SIZE / outline.w, SIZE / outline.h);
  const boxes: { x: number; y: number; half: number }[] = [];
  const labels: { id: string; text: string; x: number; y: number; heat: number }[] = [];
  const ordered = outline.areas
    .flatMap((item) => {
      const shape = shapes.get(item.id);
      return shape?.label && shape.heat > 0 ? [{ item, shape, text: shape.label }] : [];
    })
    .sort((a, b) => Number(b.shape.value) - Number(a.shape.value))
    .slice(0, MAX_LABELS);
  for (const { item, shape, text } of ordered) {
    if (labels.length >= limit) break;
    const x = item.x * scale;
    const y = item.y * scale;
    const half = (text.length * 7 + 6) / 2;
    if (boxes.some((box) => Math.abs(box.x - x) < box.half + half && Math.abs(box.y - y) < 16)) continue;
    boxes.push({ x, y, half });
    labels.push({ id: item.id, text, x: item.x, y: item.y, heat: shape.heat });
  }
  return labels;
}

export function RegionMap({
  label,
  outline,
  shapeOf,
  labelLimit,
  hover,
  onHover,
  onOpen,
  describe,
  tipOf,
}: {
  label: string;
  outline: ReturnType<typeof useOutline>;
  shapeOf: (id: string) => MapShape;
  labelLimit: number;
  hover: string | null;
  onHover: (key: string | null) => void;
  onOpen: (key: string) => void;
  /** "name · value" of the tooltip and of the area title. */
  describe: (shape: MapShape) => string | null;
  /** Content of the hover tooltip (the shared chart box); `null` shows none. */
  tipOf: (shape: MapShape) => TipContent | null;
}) {
  if (outline.isPending) return <LoadingPanel title="Carregando mapa…" lines={4} />;
  if (outline.isError) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-12">
        <span className="font-semibold">Mapa indisponível</span>
        <Button variant="secondary" size="sm" loading={outline.isRefetching} onClick={() => void outline.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  }
  const map = outline.data;
  const shapes = new Map(map.areas.map((item) => [item.id, shapeOf(item.id)]));
  const hovered = hover === null ? undefined : map.areas.find((item) => shapes.get(item.id)?.key === hover);
  const hoveredShape = hovered && shapes.get(hovered.id);
  const hoveredTip = hoveredShape ? tipOf(hoveredShape) : null;
  const percentX = (x: number) => `${(x / map.w) * 100}%`;
  const percentY = (y: number) => `${(y / map.h) * 100}%`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative mx-auto w-full" style={{ aspectRatio: `${map.w} / ${map.h}`, maxWidth: Math.round(Math.min(SIZE, (SIZE * map.w) / map.h)) }}>
        {/* Pointer shortcut only: the ranking list beside the map opens the same areas from the keyboard. */}
        <svg role="group" aria-label={label} viewBox={`0 0 ${map.w} ${map.h}`} className="absolute inset-0 h-full w-full">
          {map.areas.map((item) => {
            const shape = shapes.get(item.id) as MapShape;
            const key = shape.key;
            const title = describe(shape);
            return (
              <path
                key={item.id}
                data-area={item.id}
                d={item.d}
                fill={heatColor(shape.heat)}
                stroke="#FFFFFF"
                strokeWidth={0.6}
                strokeLinejoin="round"
                className={key === null ? undefined : "cursor-pointer"}
                onClick={key === null ? undefined : () => onOpen(key)}
                onMouseEnter={() => onHover(key)}
                onMouseLeave={() => onHover(null)}
              >
                {/* The hovered area shows the panel's tooltip instead of the browser's. */}
                {title !== null && (key === null || key !== hover) ? <title>{title}</title> : null}
              </path>
            );
          })}
          {hovered ? <path d={hovered.d} fill="none" stroke="#1D1D1B" strokeWidth={1.8} strokeLinejoin="round" className="pointer-events-none" /> : null}
        </svg>
        {placeLabels(map, shapes, labelLimit).map((item) => (
          <span
            key={item.id}
            aria-hidden="true"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] font-semibold"
            // A halo of the area's own tone keeps the name readable when it is wider than a small city.
            style={{ left: percentX(item.x), top: percentY(item.y), color: heatText(item.heat), textShadow: Array(4).fill(`0 0 3px ${item.heat >= 4 ? heatColor(item.heat) : "#FFFFFF"}`).join(", ") }}
          >
            {item.text}
          </span>
        ))}
        {hovered && hoveredShape && hoveredTip ? (
          <span
            role="tooltip"
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+8px)]"
            style={{ left: percentX(hovered.x), top: percentY(hovered.y) }}
          >
            <ChartTipCard {...hoveredTip} />
          </span>
        ) : null}
      </div>
      <p className="m-0 text-center text-xs text-fg-faint">Malhas territoriais: IBGE</p>
    </div>
  );
}
