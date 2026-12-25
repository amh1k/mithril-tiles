"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import {
  AdminForm,
  CheckField,
  LedgerRow,
  SelectField,
} from "@/features/admin/admin-ui";
import {
  wordPackMutationSchema,
  wordMutationSchema,
  type WordPackMutation,
  type WordMutation,
} from "@/features/admin/word-pack-management";
import type { WordPack } from "@/features/rooms/word-pack";
import { apiErrorMessage } from "@/lib/api/errors";

type WordPackDashboardProps = {
  initialWordPacks: WordPack[];
};

type FormMode = "create" | "edit" | null;

const emptyForm: WordPackMutation = {
  name: "",
  slug: "",
  description: "",
  is_active: true,
};

const emptyWordForm: WordMutation = {
  text: "",
  difficulty: "medium",
};

export function WordPackDashboard({
  initialWordPacks,
}: WordPackDashboardProps) {
  const [wordPacks, setWordPacks] = useState(initialWordPacks);
  const [formMode, setFormMode] = useState<FormMode>(null);
  const [editingPackID, setEditingPackID] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<WordPackMutation>(emptyForm);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingPackID, setDeletingPackID] = useState<string | null>(null);
  const [isWordFormOpen, setIsWordFormOpen] = useState(false);
  const [selectedWordPackID, setSelectedWordPackID] = useState("");
  const [wordFormValues, setWordFormValues] = useState<WordMutation>(emptyWordForm);
  const [isSavingWord, setIsSavingWord] = useState(false);

  function openCreateForm() {
    setIsWordFormOpen(false);
    setFormMode("create");
    setEditingPackID(null);
    setFormValues(emptyForm);
    setErrorMessage(null);
  }

  function openEditForm(wordPack: WordPack) {
    setIsWordFormOpen(false);
    setFormMode("edit");
    setEditingPackID(wordPack.id);
    setFormValues({
      name: wordPack.name,
      slug: wordPack.slug,
      description: wordPack.description,
      is_active: wordPack.is_active,
    });
    setErrorMessage(null);
  }

  function closeForm() {
    if (!isSaving) {
      setFormMode(null);
      setEditingPackID(null);
      setErrorMessage(null);
    }
  }

  function openWordForm() {
    setFormMode(null);
    setEditingPackID(null);
    setSelectedWordPackID(wordPacks[0]?.id ?? "");
    setWordFormValues(emptyWordForm);
    setErrorMessage(null);
    setIsWordFormOpen(true);
  }

  function closeWordForm() {
    if (!isSavingWord) {
      setIsWordFormOpen(false);
      setErrorMessage(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedValues = wordPackMutationSchema.safeParse(formValues);
    if (!parsedValues.success) {
      setErrorMessage(
        parsedValues.error.issues[0]?.message ?? "Check the form values.",
      );
      return;
    }

    const isEditing = formMode === "edit" && editingPackID !== null;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      const response = await fetch(
        isEditing
          ? `/api/admin/word-packs/${editingPackID}`
          : "/api/admin/word-packs",
        {
          method: isEditing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(parsedValues.data),
        },
      );
      const responseBody = await response.json().catch(() => undefined);
      if (!response.ok) {
        setErrorMessage(readErrorMessage(responseBody));
        return;
      }

      const createdOrUpdatedPack = responseBody?.word_pack as
        WordPack | undefined;
      if (!createdOrUpdatedPack) {
        setErrorMessage("The archive returned an invalid word pack.");
        return;
      }

      setWordPacks((currentWordPacks) =>
        isEditing
          ? currentWordPacks.map((wordPack) =>
              wordPack.id === createdOrUpdatedPack.id
                ? createdOrUpdatedPack
                : wordPack,
            )
          : [createdOrUpdatedPack, ...currentWordPacks],
      );
      setFormMode(null);
      setEditingPackID(null);
      setFormValues(emptyForm);
    } catch {
      setErrorMessage("The word pack service is temporarily unavailable.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(wordPack: WordPack) {
    if (!window.confirm(`Delete “${wordPack.name}”? This cannot be undone.`)) {
      return;
    }

    setDeletingPackID(wordPack.id);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/admin/word-packs/${wordPack.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setErrorMessage(
          readErrorMessage(await response.json().catch(() => undefined)),
        );
        return;
      }
      setWordPacks((currentWordPacks) =>
        currentWordPacks.filter(
          (currentWordPack) => currentWordPack.id !== wordPack.id,
        ),
      );
    } catch {
      setErrorMessage("The word pack service is temporarily unavailable.");
    } finally {
      setDeletingPackID(null);
    }
  }

  async function handleWordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedWordPackID) {
      setErrorMessage("Choose a word pack before adding a word.");
      return;
    }

    const parsedValues = wordMutationSchema.safeParse(wordFormValues);
    if (!parsedValues.success) {
      setErrorMessage(
        parsedValues.error.issues[0]?.message ?? "Check the word values.",
      );
      return;
    }

    setIsSavingWord(true);
    setErrorMessage(null);
    try {
      const response = await fetch(
        `/api/admin/word-packs/${selectedWordPackID}/words`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(parsedValues.data),
        },
      );
      if (!response.ok) {
        setErrorMessage(
          readErrorMessage(await response.json().catch(() => undefined)),
        );
        return;
      }

      setIsWordFormOpen(false);
      setWordFormValues(emptyWordForm);
    } catch {
      setErrorMessage("The word service is temporarily unavailable.");
    } finally {
      setIsSavingWord(false);
    }
  }

  function changeForm(change: Partial<WordPackMutation>) {
    setFormValues((values) => ({ ...values, ...change }));
  }

  return (
    <>
      <div className="admin__toolbar">
        <Button
          disabled={wordPacks.length === 0}
          onClick={openWordForm}
          variant="secondary"
        >
          Add word
        </Button>
        <Button onClick={openCreateForm}>Create word pack</Button>
      </div>

      {errorMessage && (
        <p className="field__error" role="alert">
          {errorMessage}
        </p>
      )}

      {formMode && (
        <AdminForm
          closeLabel="Close form"
          isSaving={isSaving}
          onClose={closeForm}
          onSubmit={handleSubmit}
          submitLabel={formMode === "create" ? "Create pack" : "Save changes"}
          title={formMode === "create" ? "New word pack" : "Edit word pack"}
        >
          <TextField
            label="Name"
            onChange={(event) => changeForm({ name: event.target.value })}
            value={formValues.name}
          />
          <TextField
            label="Slug"
            onChange={(event) => changeForm({ slug: event.target.value })}
            value={formValues.slug}
          />
          <div className="field">
            <label className="field__label" htmlFor="word-pack-description">
              Description
            </label>
            <textarea
              className="input admin-form__text"
              id="word-pack-description"
              maxLength={500}
              onChange={(event) =>
                changeForm({ description: event.target.value })
              }
              value={formValues.description}
            />
          </div>
          <CheckField
            checked={formValues.is_active}
            label="Make this word pack available in lobbies"
            onChange={(event) => changeForm({ is_active: event.target.checked })}
          />
        </AdminForm>
      )}

      {isWordFormOpen && (
        <AdminForm
          closeLabel="Close add word form"
          description="Pick a word pack. The word joins its future rounds."
          isSaving={isSavingWord}
          onClose={closeWordForm}
          onSubmit={handleWordSubmit}
          submitLabel="Add word"
          title="Add a word"
        >
          <SelectField
            label="Word pack"
            onChange={(event) => setSelectedWordPackID(event.target.value)}
            value={selectedWordPackID}
          >
            {wordPacks.map((wordPack) => (
              <option key={wordPack.id} value={wordPack.id}>
                {wordPack.name} (/{wordPack.slug})
              </option>
            ))}
          </SelectField>
          <TextField
            label="Word"
            onChange={(event) => {
              const text = event.target.value;
              setWordFormValues((values) => ({ ...values, text }));
            }}
            value={wordFormValues.text}
          />
          <SelectField
            label="Difficulty"
            onChange={(event) => {
              const difficulty = event.target
                .value as WordMutation["difficulty"];
              setWordFormValues((values) => ({ ...values, difficulty }));
            }}
            value={wordFormValues.difficulty}
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </SelectField>
        </AdminForm>
      )}

      {wordPacks.length === 0 ? (
        <p className="ledger__empty">No word packs have been created yet.</p>
      ) : (
        <ul className="ledger">
          {wordPacks.map((wordPack) => (
            <LedgerRow
              isActive={wordPack.is_active}
              isDeleting={deletingPackID === wordPack.id}
              key={wordPack.id}
              name={wordPack.name}
              onDelete={() => void handleDelete(wordPack)}
              onEdit={() => openEditForm(wordPack)}
            >
              <p className="ledger__slug">/{wordPack.slug}</p>
              <p className="muted">
                {wordPack.description || "No description has been recorded."}
              </p>
            </LedgerRow>
          ))}
        </ul>
      )}
    </>
  );
}

function readErrorMessage(body: unknown): string {
  return apiErrorMessage(body, "The request could not be completed.");
}
