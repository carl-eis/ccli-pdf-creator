import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState, type Dispatch } from "react";
import type { ChartOptions } from "../api";
import { ccliNumber, type Row, type RowAction } from "../setlist";
import { ChartOptionsForm } from "./ChartOptionsForm";
import { KeyPicker } from "./KeyPicker";

interface Props {
  rows: Row[];
  dispatch: Dispatch<RowAction>;
  defaults: ChartOptions;
  onResolve: (row: Row) => void;
  disabled: boolean;
}

export function SetlistEditor({
  rows,
  dispatch,
  defaults,
  onResolve,
  disabled,
}: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function onDragEnd(e: DragEndEvent) {
    if (e.over && e.active.id !== e.over.id) {
      dispatch({
        type: "move",
        fromId: String(e.active.id),
        toId: String(e.over.id),
      });
    }
  }

  return (
    <section className="setlist" aria-label="Setlist">
      <h2>Setlist</h2>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={rows.map((r) => r.id)}
          strategy={verticalListSortingStrategy}
        >
          <ol className="rows">
            {rows.map((row, i) => (
              <SortableRow
                key={row.id}
                row={row}
                number={i + 1}
                dispatch={dispatch}
                defaults={defaults}
                onResolve={onResolve}
                disabled={disabled}
                canRemove={rows.length > 1 || row.input !== ""}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <button
        className="add-row"
        onClick={() => dispatch({ type: "add" })}
        disabled={disabled}
      >
        + Add song
      </button>
    </section>
  );
}

interface RowProps {
  row: Row;
  number: number;
  dispatch: Dispatch<RowAction>;
  defaults: ChartOptions;
  onResolve: (row: Row) => void;
  disabled: boolean;
  canRemove: boolean;
}

function SortableRow({
  row,
  number,
  dispatch,
  defaults,
  onResolve,
  disabled,
  canRemove,
}: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: row.id, disabled });
  const [showOptions, setShowOptions] = useState(false);
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const isNumber = ccliNumber(row.input) !== null;
  const song = row.song;
  const label = `Song ${number}`;

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`row${isDragging ? " dragging" : ""}${song ? " resolved" : ""}`}
    >
      <div className="row-main">
        <button
          className="handle"
          aria-label={`Reorder ${label}`}
          disabled={disabled}
          {...attributes}
          {...listeners}
        >
          ⠿
        </button>
        <span className="row-number">{String(number).padStart(2, "0")}</span>

        {song ? (
          <div className="song">
            <span className="title">{song.title}</span>
            <span className="muted"> #{song.songNumber}</span>
            {song.authors.length > 0 && (
              <span className="authors">{song.authors.join(", ")}</span>
            )}
          </div>
        ) : (
          <form
            className="row-input"
            onSubmit={(e) => {
              e.preventDefault();
              if (row.input.trim()) onResolve(row);
            }}
          >
            <input
              aria-label={`${label}: name or CCLI number`}
              placeholder="Song name or CCLI number"
              value={row.input}
              disabled={disabled || row.busy}
              onChange={(e) =>
                dispatch({ type: "input", id: row.id, input: e.target.value })
              }
            />
            <button
              type="submit"
              disabled={disabled || row.busy || !row.input.trim()}
            >
              {row.busy ? "Looking up…" : isNumber ? "Look up" : "Search"}
            </button>
          </form>
        )}

        <div className="row-actions">
          {song && (
            <button
              onClick={() =>
                dispatch({ type: "input", id: row.id, input: row.input })
              }
              disabled={disabled}
              title="Choose a different song"
            >
              Change
            </button>
          )}
          <button
            className={row.options ? "on" : ""}
            aria-expanded={showOptions}
            aria-label={`Chart options for ${label}`}
            title="Chart options for this song"
            onClick={() => setShowOptions((s) => !s)}
            disabled={disabled}
          >
            ⚙
          </button>
          <button
            className="remove"
            aria-label={`Remove ${label}`}
            onClick={() => dispatch({ type: "remove", id: row.id })}
            disabled={disabled || !canRemove}
          >
            ×
          </button>
        </div>
      </div>

      {row.error && <p className="error">{row.error}</p>}
      {song?.chordsProblem && (
        <p className="warning">{song.chordsProblem.message}</p>
      )}

      {song && (
        <KeyPicker
          options={song.keyOptions}
          defaultKey={song.defaultKey}
          selected={row.keys}
          onChange={(keys) => dispatch({ type: "keys", id: row.id, keys })}
          disabled={disabled}
        />
      )}
      {song && row.keys.length === 0 && (
        <p className="warning">Pick at least one key.</p>
      )}

      {showOptions && (
        <div className="row-options">
          <label>
            <input
              type="checkbox"
              checked={row.options !== null}
              onChange={(e) =>
                dispatch({
                  type: "options",
                  id: row.id,
                  options: e.target.checked ? { ...defaults } : null,
                })
              }
            />{" "}
            Use different chart options for this song
          </label>
          {row.options && (
            <ChartOptionsForm
              idPrefix={row.id}
              value={row.options}
              onChange={(options) =>
                dispatch({ type: "options", id: row.id, options })
              }
            />
          )}
        </div>
      )}
    </li>
  );
}
