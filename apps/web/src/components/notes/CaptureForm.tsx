import { NOTE_BODY_MAX_CHARS } from "@refrisson/shared";
import type { FormEvent } from "react";
import { AlertIcon } from "../Icons";
import { LiquidInput } from "../LiquidControls";

export type CaptureKind = "url" | "text";

interface CaptureFormProps {
  kind: CaptureKind;
  onKindChange: (kind: CaptureKind) => void;
  url: string;
  onUrlChange: (value: string) => void;
  text: string;
  onTextChange: (value: string) => void;
  title: string;
  onTitleChange: (value: string) => void;
  tags: string;
  onTagsChange: (value: string) => void;
  error: string | null;
  capturing: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function CaptureForm(props: CaptureFormProps) {
  const { capturing, error, kind, onSubmit, tags, text, title, url } = props;
  return (
    <form id="note-capture-form" className="note-editor__form" onSubmit={onSubmit}>
      <fieldset className="note-field note-capture-modes">
        <legend className="note-field__label">Source</legend>
        <div className="choice-row">
          <label className="choice">
            <input
              type="radio"
              name="note-capture-kind"
              checked={kind === "url"}
              onChange={() => props.onKindChange("url")}
              disabled={capturing}
            />
            <span>URL</span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="note-capture-kind"
              checked={kind === "text"}
              onChange={() => props.onKindChange("text")}
              disabled={capturing}
            />
            <span>Text</span>
          </label>
        </div>
      </fieldset>
      {kind === "url" ? (
        <div className="note-field">
          <label className="note-field__label" htmlFor="note-capture-url">
            Page URL
          </label>
          <LiquidInput
            clearLabel="Clear capture URL"
            disabled={capturing}
            id="note-capture-url"
            inputMode="url"
            onValueChange={props.onUrlChange}
            placeholder="https://example.com/article"
            required
            type="url"
            value={url}
          />
          <p className="note-field__hint">
            This saves the main article as Markdown. Your configured model cleans the text. New
            captures wait for your review. Move a capture to a note to use it.
          </p>
        </div>
      ) : (
        <div className="note-field">
          <label className="note-field__label" htmlFor="note-capture-text">
            Captured text
          </label>
          <textarea
            id="note-capture-text"
            className="note-field__textarea note-capture__textarea"
            value={text}
            onChange={(event) => props.onTextChange(event.target.value)}
            placeholder="Paste text to save as a note..."
            maxLength={NOTE_BODY_MAX_CHARS}
            rows={8}
            required
            disabled={capturing}
          />
        </div>
      )}
      <div className="note-field">
        <label className="note-field__label" htmlFor="note-capture-title-input">
          Title (optional)
        </label>
        <LiquidInput
          clearLabel="Clear capture title"
          disabled={capturing}
          id="note-capture-title-input"
          maxLength={200}
          onValueChange={props.onTitleChange}
          placeholder="Derived automatically"
          type="text"
          value={title}
        />
      </div>
      <div className="note-field">
        <label className="note-field__label" htmlFor="note-capture-tags">
          Tags
        </label>
        <LiquidInput
          clearLabel="Clear capture tags"
          disabled={capturing}
          id="note-capture-tags"
          onValueChange={props.onTagsChange}
          placeholder="garden, home"
          type="text"
          value={tags}
        />
        <p className="note-field__hint">Separate tags with commas.</p>
      </div>
      {error ? (
        <p className="note-feedback note-feedback--error" role="alert">
          <AlertIcon />
          <span>{error}</span>
        </p>
      ) : null}
    </form>
  );
}
