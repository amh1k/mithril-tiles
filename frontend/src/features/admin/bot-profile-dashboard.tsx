"use client";

import { useEffect, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import {
  AdminForm,
  CheckField,
  LedgerRow,
  SelectField,
} from "@/features/admin/admin-ui";
import {
  botProfileMutationSchema,
  botProfilesResponseSchema,
  type BotProfile,
  type BotProfileMutation,
} from "@/features/rooms/bot-profiles";
import { apiErrorMessage } from "@/lib/api/errors";

type FormMode = "create" | "edit" | null;

type BotProfileForm = Omit<BotProfileMutation, "avatar_url"> & {
  avatar_url: string;
};

const emptyForm: BotProfileForm = {
  name: "",
  difficulty: "normal",
  behavior_style: "balanced",
  avatar_url: "",
  is_active: true,
};

export function BotProfileDashboard() {
  const [botProfiles, setBotProfiles] = useState<BotProfile[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [formMode, setFormMode] = useState<FormMode>(null);
  const [editingBotID, setEditingBotID] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<BotProfileForm>(emptyForm);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingBotID, setDeletingBotID] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadBotProfiles() {
      try {
        const response = await fetch("/api/admin/bot-profiles", {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        });
        const parsedResponse = botProfilesResponseSchema.safeParse(
          await response.json().catch(() => undefined),
        );
        if (!response.ok || !parsedResponse.success) {
          throw new Error("The bot profiles could not be loaded.");
        }
        setBotProfiles(parsedResponse.data.bot_profiles);
        setStatus("ready");
      } catch {
        if (!controller.signal.aborted) {
          setStatus("failed");
        }
      }
    }

    void loadBotProfiles();
    return () => controller.abort();
  }, []);

  function openCreateForm() {
    setFormMode("create");
    setEditingBotID(null);
    setFormValues(emptyForm);
    setErrorMessage(null);
  }

  function openEditForm(botProfile: BotProfile) {
    setFormMode("edit");
    setEditingBotID(botProfile.id);
    setFormValues({
      name: botProfile.name,
      difficulty: botProfile.difficulty as BotProfileMutation["difficulty"],
      behavior_style: botProfile.behavior_style,
      avatar_url: botProfile.avatar_url ?? "",
      is_active: botProfile.is_active,
    });
    setErrorMessage(null);
  }

  function closeForm() {
    if (!isSaving) {
      setFormMode(null);
      setEditingBotID(null);
      setErrorMessage(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedValues = botProfileMutationSchema.safeParse({
      ...formValues,
      avatar_url: formValues.avatar_url.trim() || null,
    });
    if (!parsedValues.success) {
      setErrorMessage(parsedValues.error.issues[0]?.message ?? "Check the bot details.");
      return;
    }

    const isEditing = formMode === "edit" && editingBotID !== null;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const response = await fetch(
        isEditing ? `/api/admin/bot-profiles/${editingBotID}` : "/api/admin/bot-profiles",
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
      const botProfile = responseBody?.bot_profile as BotProfile | undefined;
      if (!botProfile) {
        setErrorMessage("The archive returned an invalid bot profile.");
        return;
      }
      setBotProfiles((currentProfiles) =>
        isEditing
          ? currentProfiles.map((profile) => profile.id === botProfile.id ? botProfile : profile)
          : [...currentProfiles, botProfile].sort((left, right) => left.name.localeCompare(right.name)),
      );
      setFormMode(null);
      setEditingBotID(null);
      setFormValues(emptyForm);
    } catch {
      setErrorMessage("The bot profile service is temporarily unavailable.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(botProfile: BotProfile) {
    if (!window.confirm(`Delete “${botProfile.name}”? Game history will prevent removal if it uses this bot.`)) {
      return;
    }
    setDeletingBotID(botProfile.id);
    setErrorMessage(null);
    try {
      const response = await fetch(`/api/admin/bot-profiles/${botProfile.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setErrorMessage(readErrorMessage(await response.json().catch(() => undefined)));
        return;
      }
      setBotProfiles((currentProfiles) => currentProfiles.filter((profile) => profile.id !== botProfile.id));
    } catch {
      setErrorMessage("The bot profile service is temporarily unavailable.");
    } finally {
      setDeletingBotID(null);
    }
  }

  function changeForm(change: Partial<BotProfileForm>) {
    setFormValues((values) => ({ ...values, ...change }));
  }

  return (
    <>
      <div className="admin__toolbar">
        <Button onClick={openCreateForm}>Create bot</Button>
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
          submitLabel={formMode === "create" ? "Create bot" : "Save changes"}
          title={formMode === "create" ? "Create bot profile" : "Edit bot profile"}
        >
          <TextField
            label="Name"
            onChange={(event) => changeForm({ name: event.target.value })}
            value={formValues.name}
          />
          <SelectField
            label="Difficulty"
            onChange={(event) =>
              changeForm({
                difficulty: event.target
                  .value as BotProfileMutation["difficulty"],
              })
            }
            value={formValues.difficulty}
          >
            <option value="easy">Easy</option>
            <option value="normal">Normal</option>
            <option value="hard">Hard</option>
            <option value="custom">Custom</option>
          </SelectField>
          <TextField
            label="Behavior style"
            onChange={(event) =>
              changeForm({ behavior_style: event.target.value })
            }
            value={formValues.behavior_style}
          />
          <TextField
            label="Avatar URL (optional)"
            onChange={(event) => changeForm({ avatar_url: event.target.value })}
            type="url"
            value={formValues.avatar_url}
          />
          <CheckField
            checked={formValues.is_active}
            label="Make this bot available in room lobbies"
            onChange={(event) => changeForm({ is_active: event.target.checked })}
          />
        </AdminForm>
      )}

      {status === "loading" && (
        <p className="ledger__empty" role="status">
          Loading bot profiles…
        </p>
      )}
      {status === "failed" && (
        <p className="ledger__empty" role="alert">
          Bot profiles could not be loaded. Please try again shortly.
        </p>
      )}
      {status === "ready" && botProfiles.length === 0 && (
        <p className="ledger__empty">No bot profiles have been created yet.</p>
      )}
      {status === "ready" && botProfiles.length > 0 && (
        <ul className="ledger">
          {botProfiles.map((botProfile) => (
            <LedgerRow
              isActive={botProfile.is_active}
              isDeleting={deletingBotID === botProfile.id}
              key={botProfile.id}
              name={botProfile.name}
              onDelete={() => void handleDelete(botProfile)}
              onEdit={() => openEditForm(botProfile)}
            >
              <dl className="ledger__facts">
                <div>
                  <dt>Difficulty</dt>
                  <dd>{botProfile.difficulty}</dd>
                </div>
                <div>
                  <dt>Style</dt>
                  <dd>{botProfile.behavior_style}</dd>
                </div>
              </dl>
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
