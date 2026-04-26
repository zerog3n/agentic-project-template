const state = {
  page: "tasks",
  overview: {
    runs: [],
    integrations: [],
    recentMessages: [],
    metrics: createEmptyMetrics(),
    context: {
      documents: [],
      controls: [],
      updatedAt: new Date(0).toISOString(),
    },
  },
  selectedTaskId: null,
  selectedThreadId: "general",
  selectedIntegrationId: null,
  integrationDraftType: "slack",
  taskCache: new Map(),
  connection: "connecting",
  contextSaving: false,
};

const app = document.querySelector("#app");

await refreshOverview();
renderApp();
attachGlobalListeners();
connectEvents();

async function refreshOverview() {
  const response = await fetch("/api/overview");
  state.overview = await response.json();

  if (!state.selectedTaskId && state.overview.runs[0]) {
    state.selectedTaskId = state.overview.runs[0].runId;
  }

  if (state.selectedThreadId !== "general" && !state.overview.runs.some((task) => task.runId === state.selectedThreadId)) {
    state.selectedThreadId = "general";
  }
}

function attachGlobalListeners() {
  document.addEventListener("click", handleClick);
  document.addEventListener("submit", (event) => {
    void handleSubmit(event);
  });
  document.addEventListener("change", (event) => {
    void handleChange(event);
  });
}

function handleClick(event) {
  const target = event.target;

  if (!(target instanceof HTMLElement)) {
    return;
  }

  const pageButton = target.closest("[data-page]");
  if (pageButton instanceof HTMLElement) {
    state.page = pageButton.dataset.page;
    renderApp();
    return;
  }

  const taskButton = target.closest("[data-task-id]");
  if (taskButton instanceof HTMLElement) {
    const taskId = taskButton.dataset.taskId;
    if (taskId) {
      state.selectedTaskId = taskId;
      if (state.page === "chat") {
        state.selectedThreadId = taskId;
      }
      renderApp();
      void ensureTaskLoaded(taskId);
    }
    return;
  }

  const selectOption = target.closest("[data-select-option]");
  if (selectOption instanceof HTMLElement) {
    event.preventDefault();
    const customSelect = selectOption.closest("[data-custom-select]");
    const value = selectOption.getAttribute("data-value") ?? "";

    if (!(customSelect instanceof HTMLElement)) {
      return;
    }

    const hiddenInput = customSelect.querySelector("input[type='hidden']");
    if (hiddenInput instanceof HTMLInputElement) {
      hiddenInput.value = value;
    }

    const mode = customSelect.getAttribute("data-select-mode") ?? "";
    const contextControl = customSelect.getAttribute("data-context-control");
    const details = customSelect.querySelector("details");

    if (details instanceof HTMLDetailsElement) {
      details.open = false;
    }

    if (mode === "integration-type") {
      state.integrationDraftType = value;
      renderApp();
      return;
    }

    if (mode === "context-enum" && contextControl) {
      void updateContextState({
        controls: {
          [contextControl]: value,
        },
      });
      return;
    }

    renderApp();
    return;
  }

  const threadButton = target.closest("[data-thread-id]");
  if (threadButton instanceof HTMLElement) {
    const threadId = threadButton.dataset.threadId;
    if (threadId) {
      state.selectedThreadId = threadId;
      renderApp();
    }
    return;
  }

  const integrationButton = target.closest("[data-integration-id]");
  if (integrationButton instanceof HTMLElement) {
    const integrationId = integrationButton.dataset.integrationId;
    state.selectedIntegrationId = integrationId ?? null;
    const selected = state.overview.integrations.find((integration) => integration.id === integrationId);
    state.integrationDraftType = selected?.type ?? "slack";
    renderApp();
    return;
  }

  const newIntegrationButton = target.closest("[data-action='new-integration']");
  if (newIntegrationButton instanceof HTMLElement) {
    state.selectedIntegrationId = null;
    state.integrationDraftType = "slack";
    renderApp();
    return;
  }

  const runSampleButton = target.closest("[data-action='run-sample']");
  if (runSampleButton instanceof HTMLElement) {
    void fetch("/api/runs/sample", { method: "POST" });
    return;
  }

  const startTaskButton = target.closest("[data-action='spawn-task']");
  if (startTaskButton instanceof HTMLElement) {
    const task = buildQuickTaskRequest();
    void fetch("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(task),
    });
    return;
  }
}

async function handleSubmit(event) {
  const form = event.target;

  if (!(form instanceof HTMLFormElement)) {
    return;
  }

  if (form.matches("[data-form='chat']")) {
    event.preventDefault();
    const formData = new FormData(form);
    const body = String(formData.get("body") ?? "").trim();

    if (!body) {
      return;
    }

    const runId = state.selectedThreadId === "general" ? undefined : state.selectedThreadId;
    const integrationId = String(formData.get("integrationId") ?? "").trim() || undefined;

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sender: "dashboard-operator",
        body,
        runId,
        integrationId,
      }),
    });

    const payload = await response.json();

    form.reset();
    await refreshOverview();
    if (payload?.runId) {
      state.selectedThreadId = payload.runId;
      state.selectedTaskId = payload.runId;
      await ensureTaskLoaded(payload.runId);
    }
    renderApp();
    return;
  }

  if (form.matches("[data-form='integration']")) {
    event.preventDefault();
    const formData = new FormData(form);
    const type = String(formData.get("type") ?? "slack");
    const settings = buildIntegrationSettings(type, formData);

    await fetch("/api/integrations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: String(formData.get("id") ?? "").trim() || undefined,
        name: String(formData.get("name") ?? "").trim(),
        type,
        enabled: formData.get("enabled") === "on",
        notes: String(formData.get("notes") ?? "").trim() || undefined,
        settings,
      }),
    });

    await refreshOverview();
    state.selectedIntegrationId = null;
    renderApp();
    return;
  }

  if (form.matches("[data-form='task']")) {
    event.preventDefault();
    const formData = new FormData(form);
    const task = {
      id: String(formData.get("id") ?? "").trim() || `task-${Math.random().toString(16).slice(2, 10)}`,
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim(),
      taskType: String(formData.get("taskType") ?? "feature"),
      targetDirectory: String(formData.get("targetDirectory") ?? "").trim(),
      executionMode: String(formData.get("executionMode") ?? "dry_run"),
      capabilities: {
        requiresApi: formData.get("requiresApi") === "on",
        endpointCount: Number(formData.get("endpointCount") ?? 1),
        requiresPersistence: formData.get("requiresPersistence") === "on",
        hasExistingDatabase: formData.get("hasExistingDatabase") === "on",
        changesCode: formData.get("changesCode") === "on",
        touchesSecuritySurface: formData.get("touchesSecuritySurface") === "on",
      },
    };

    await fetch("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(task),
    });

    await refreshOverview();
    renderApp();
  }
}

async function handleChange(event) {
  const target = event.target;

  if (!(target instanceof HTMLElement)) {
    return;
  }

  if (target.matches("[data-context-document]")) {
    const documentId = target.getAttribute("data-context-document");
    if (!documentId || !(target instanceof HTMLInputElement)) {
      return;
    }

    await updateContextState({
      documents: {
        [documentId]: {
          enabled: target.checked,
        },
      },
    });
    return;
  }

  if (target.matches("[data-context-control]")) {
    const controlId = target.getAttribute("data-context-control");
    const type = target.getAttribute("data-control-type");

    if (!controlId || !type) {
      return;
    }

    const value = readControlInputValue(target, type);
    await updateContextState({
      controls: {
        [controlId]: value,
      },
    });
    return;
  }
}

function connectEvents() {
  const source = new EventSource("/api/events");

  source.addEventListener("open", () => {
    state.connection = "live";
    renderApp();
  });

  source.addEventListener("error", () => {
    state.connection = "reconnecting";
    renderApp();
  });

  source.onmessage = async (event) => {
    const payload = JSON.parse(event.data);

    if (payload.type === "overview") {
      state.overview = payload.overview;
      renderApp();
      return;
    }

    if (payload.run?.runId) {
      state.taskCache.set(payload.run.runId, payload.run);
    }

    await refreshOverview();

    if (payload.run?.runId) {
      state.selectedTaskId ??= payload.run.runId;
    }

    renderApp();
  };
}

function renderApp() {
  app.innerHTML = `
    <div class="app-shell">
      ${renderSidebar()}
      <div class="app-main">
        ${renderTopbar()}
        <main class="page">${renderPage()}</main>
      </div>
    </div>
  `;
}

function renderSidebar() {
  const navItems = [
    { id: "tasks", label: "TASKS", icon: "/assets/icons/tasks.svg" },
    { id: "chat", label: "CHAT", icon: "/assets/icons/chat.svg" },
    { id: "context", label: "CONTEXT", icon: "/assets/icons/context.svg" },
    { id: "integrations", label: "INTEGRATIONS", icon: "/assets/icons/integrations.svg" },
  ];

  return `
    <aside class="sidebar">
      <section class="brand">
        <p class="small">Remote operator console</p>
        <h1>Agent Control Deck</h1>
        <p class="meta">Live tasks, orchestration, chat, context controls, and integration routing.</p>
      </section>
      <nav class="nav">
        ${navItems.map((item) => `
          <button class="nav-button ${state.page === item.id ? "is-active" : ""}" data-page="${item.id}">
            <span class="nav-icon"><img src="${item.icon}" alt="" loading="lazy"></span>
            <span class="nav-label">${item.label}</span>
          </button>
        `).join("")}
      </nav>
      <section class="sidebar-foot">
        <div>tasks ${state.overview.metrics.totalTasks}</div>
        <div>messages ${state.overview.metrics.totalMessages}</div>
        <div>subscribers ${state.overview.metrics.activeSubscribers}</div>
      </section>
    </aside>
  `;
}

function renderTopbar() {
  const metrics = state.overview.metrics;
  return `
    <header class="topbar">
      <div class="topbar-main">
        <h2 class="page-title">${pageTitle(state.page)}</h2>
        <div class="metric-strip">
          ${renderMetricChip("Success", percent(metrics.successRate))}
          ${renderMetricChip("Avg Latency", formatDuration(metrics.averageDurationMs))}
          ${renderMetricChip("Decision Eval", formatInteger(metrics.totalDecisionEvaluations))}
          ${renderMetricChip("Chat Load", formatInteger(metrics.taskLinkedMessages))}
          ${renderMetricChip("Builder Output", formatInteger(metrics.agentUsage.builderOutputs))}
        </div>
      </div>
      <div class="topbar-actions">
        <button class="solid-button" data-action="run-sample">Run Sample Task</button>
        <button class="outline-button" data-action="spawn-task">Spawn Quick Task</button>
        <span class="status-pill">${escapeHtml(state.connection)}</span>
      </div>
    </header>
  `;
}

function renderPage() {
  switch (state.page) {
    case "chat":
      return renderChatPage();
    case "context":
      return renderContextPage();
    case "integrations":
      return renderIntegrationsPage();
    case "tasks":
    default:
      return renderTasksPage();
  }
}

function renderTasksPage() {
  const task = getSelectedTask();
  return `
    <section class="page-grid stack">
      <div class="stats-grid">
        ${renderStatCard("Active Tasks", formatInteger(state.overview.metrics.activeTasks))}
        ${renderStatCard("Completed", formatInteger(state.overview.metrics.completedTasks))}
        ${renderStatCard("Failed", formatInteger(state.overview.metrics.failedTasks))}
        ${renderStatCard("Planner Outputs", formatInteger(state.overview.metrics.agentUsage.plannerOutputs))}
      </div>
      <div class="page-grid tasks-layout">
        <section class="panel">
          <div class="panel-header">
            <h3 class="section-title">Tasks</h3>
            <span class="status-pill">${formatInteger(state.overview.runs.length)}</span>
          </div>
          <div class="panel-body task-list">
            ${state.overview.runs.length === 0
              ? renderEmpty("No tasks yet. Run the sample task or spawn a quick task from the header.")
              : state.overview.runs.map(renderTaskCard).join("")}
          </div>
        </section>
        <section class="panel">
          <div class="panel-header">
            <h3 class="section-title">Task Detail</h3>
            <span class="status-pill ${task ? `status-${task.status}` : ""}">${escapeHtml(task?.status ?? "none")}</span>
          </div>
          <div class="panel-body">
            ${task ? renderTaskDetail(task) : renderEmpty("Select a task to inspect planner outputs, history, decisions, and generated code.")}
          </div>
        </section>
      </div>
    </section>
  `;
}

function renderChatPage() {
  const threads = buildChatThreads();
  const activeMessages = getThreadMessages(state.selectedThreadId);
  return `
    <section class="page-grid chat-layout">
      <section class="panel">
        <div class="panel-header">
          <h3 class="section-title">Chat Threads</h3>
          <span class="status-pill">${formatInteger(threads.length)}</span>
        </div>
        <div class="panel-body thread-list">
          ${threads.map(renderThreadCard).join("")}
        </div>
      </section>
      <section class="panel chat-panel">
        <div class="chat-log">
          ${activeMessages.length === 0
            ? renderEmpty("No messages in this thread yet. Send an operator message to start the conversation.")
            : activeMessages.map(renderMessageBubble).join("")}
        </div>
        <div class="composer">
          <form class="composer-form" data-form="chat">
            <div class="composer-toolbar">
              <label class="field">
                <span>Task link</span>
                <div class="custom-select-display">${escapeHtml(state.selectedThreadId === "general" ? "General chat" : state.selectedThreadId)}</div>
              </label>
              <label class="field">
                <span>Integration route</span>
                ${renderCustomSelect({
                  name: "integrationId",
                  value: "",
                  mode: "chat-integration",
                  options: [
                    { value: "", label: "Dashboard only" },
                    ...state.overview.integrations.map((integration) => ({
                      value: integration.id,
                      label: `${integration.name} · ${integration.type}`,
                    })),
                  ],
                })}
              </label>
            </div>
            <label class="field">
              <span>Message</span>
              <textarea name="body" placeholder="Message the active task thread, coordinate agents, or route to an integration."></textarea>
            </label>
            <button class="solid-button" type="submit">Send</button>
          </form>
        </div>
      </section>
    </section>
  `;
}

function renderContextPage() {
  const context = state.overview.context;
  return `
    <section class="page-grid stack">
      <div class="stats-grid">
        ${renderStatCard("Context Docs", formatInteger(context.documents.length))}
        ${renderStatCard("Controls", formatInteger(context.controls.length))}
        ${renderStatCard("Enabled Docs", formatInteger(context.documents.filter((document) => document.enabled).length))}
        ${renderStatCard("Updated", formatTimestamp(context.updatedAt))}
      </div>
      <div class="page-grid context-layout">
        <section class="panel">
          <div class="panel-header">
            <h3 class="section-title">Discovered Context</h3>
            <span class="status-pill">${state.contextSaving ? "saving" : "live"}</span>
          </div>
          <div class="panel-body context-doc-grid">
            <div class="doc-list">
              ${context.documents.map(renderContextDoc).join("")}
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header">
            <h3 class="section-title">Context Controls</h3>
            <span class="status-pill">${formatInteger(context.controls.length)}</span>
          </div>
          <div class="panel-body control-list">
            ${context.controls.map(renderContextControl).join("")}
          </div>
        </section>
      </div>
    </section>
  `;
}

function renderIntegrationsPage() {
  const selected = state.selectedIntegrationId
    ? state.overview.integrations.find((integration) => integration.id === state.selectedIntegrationId) ?? null
    : null;
  const draftType = selected?.type ?? state.integrationDraftType;

  return `
    <section class="page-grid integrations-layout">
      <section class="panel">
        <div class="panel-header">
          <h3 class="section-title">Integration Catalog</h3>
          <div class="topbar-actions">
            <span class="status-pill">${formatInteger(state.overview.integrations.length)}</span>
            <button class="ghost-button" data-action="new-integration">New Integration</button>
          </div>
        </div>
        <div class="panel-body integration-grid">
          <div class="integration-list">
            ${state.overview.integrations.length === 0
              ? renderEmpty("No integrations configured yet. Add Slack, Telegram, Discord, Signal, or webhook routes.")
              : state.overview.integrations.map(renderIntegrationCard).join("")}
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-header">
          <h3 class="section-title">Integration Detail</h3>
          <span class="status-pill">${escapeHtml(selected?.type ?? draftType)}</span>
        </div>
        <div class="panel-body">
          ${renderIntegrationForm(selected, draftType)}
        </div>
      </section>
    </section>
  `;
}

function renderTaskCard(task) {
  return `
    <button class="task-card ${task.runId === state.selectedTaskId ? "is-selected" : ""}" data-task-id="${escapeHtml(task.runId)}">
      <h4 class="task-name">${escapeHtml(task.title)}</h4>
      <div class="meta-row">
        <div class="meta">${escapeHtml(task.runId)}</div>
        <div class="meta status-${task.status}">${escapeHtml(task.status)}</div>
      </div>
      <div class="badge-row">
        <span class="mini-pill">${escapeHtml(task.executionMode)}</span>
        <span class="mini-pill">history ${formatInteger(task.historyCount)}</span>
        <span class="mini-pill">steps ${formatInteger(task.stepCounts.completed)}/${formatInteger(totalSteps(task.stepCounts))}</span>
      </div>
    </button>
  `;
}

function renderTaskDetail(task) {
  const detail = getCachedTask(task.runId);
  const plan = detail?.state?.plan;
  const history = detail?.state?.history ?? [];
  const fileChanges = [
    ...(detail?.state?.builderOutputs ?? []).flatMap((output) =>
      output.fileChanges.map((change) => ({
        source: `builder · ${output.stepId}`,
        path: change.path,
        reason: change.reason,
        code: change.after ?? "",
      }))),
    ...(detail?.state?.testerOutputs ?? []).flatMap((output) =>
      output.testFiles.map((change) => ({
        source: `tester · ${output.batchId}`,
        path: change.path,
        reason: change.reason,
        code: change.after ?? "",
      }))),
  ];

  return `
    <div class="stack">
      <div class="task-inspector-grid">
        ${renderStatCard("Mode", escapeHtml(detail?.request.executionMode ?? task.executionMode))}
        ${renderStatCard("Plan Steps", formatInteger(plan?.steps.length ?? 0))}
        ${renderStatCard("Decision Matches", formatInteger(detail?.appliedDecisions.length ?? 0))}
        ${renderStatCard("History Events", formatInteger(history.length))}
      </div>
      <section class="panel">
        <div class="panel-header">
          <h4 class="section-title">Planner Summary</h4>
        </div>
        <div class="panel-body">
          <div class="meta">${escapeHtml(plan?.summary ?? "No planner output loaded yet.")}</div>
          <div class="code-list">
            ${renderCodeCard("plan.json", JSON.stringify(plan?.steps ?? [], null, 2), "json", "owned steps")}
          </div>
        </div>
      </section>
      <div class="detail-sections">
        <section class="panel">
          <div class="panel-header">
            <h4 class="section-title">Orchestration History</h4>
          </div>
          <div class="panel-body history-list">
            ${history.length === 0 ? renderEmpty("No orchestration history available yet.") : history.map(renderHistoryItem).join("")}
          </div>
        </section>
        <section class="panel">
          <div class="panel-header">
            <h4 class="section-title">Decision Trace</h4>
          </div>
          <div class="panel-body">
            ${renderCodeCard("decision-trace.json", JSON.stringify(detail?.decisionLog ?? [], null, 2), "json", "decision evaluations")}
          </div>
        </section>
      </div>
      <section class="panel">
        <div class="panel-header">
          <h4 class="section-title">Generated Code</h4>
        </div>
        <div class="panel-body code-list">
          ${fileChanges.length === 0
            ? renderEmpty("No generated file changes available for this task.")
            : fileChanges.map((change) => renderCodeCard(change.path, change.code, detectLanguage(change.path), change.source, change.reason)).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderThreadCard(thread) {
  return `
    <button class="thread-card ${thread.id === state.selectedThreadId ? "is-selected" : ""}" data-thread-id="${escapeHtml(thread.id)}">
      <h4 class="thread-name">${escapeHtml(thread.label)}</h4>
      <div class="meta">${escapeHtml(thread.subtitle)}</div>
      <div class="badge-row">
        <span class="mini-pill">${formatInteger(thread.messageCount)} msgs</span>
      </div>
    </button>
  `;
}

function renderMessageBubble(message) {
  return `
    <div class="message-row ${escapeHtml(message.direction)}">
      <article class="message-bubble">
        <div class="meta">${escapeHtml(message.sender)} · ${formatTimestamp(message.timestamp)} · ${escapeHtml(message.transport)}</div>
        <div class="message-body">${escapeHtml(message.body)}</div>
        ${message.delivery ? `<div class="meta">${escapeHtml(message.delivery.message)}</div>` : ""}
      </article>
    </div>
  `;
}

function renderContextDoc(document) {
  return `
    <article class="doc-card">
      <div class="switch-row">
        <div>
          <h4 class="task-name">${escapeHtml(document.name)}</h4>
          <div class="meta">${escapeHtml(document.fileName)}</div>
        </div>
        <label class="switch">
          <input type="checkbox" data-context-document="${escapeHtml(document.id)}" ${document.enabled ? "checked" : ""}>
          <span class="switch-track"></span>
        </label>
      </div>
      <p class="meta">${escapeHtml(document.summary)}</p>
      <details class="context-doc-details">
        <summary>
          <span>${escapeHtml(document.enabled ? "Show document" : "Show disabled document")}</span>
          <span class="context-doc-caret">▾</span>
        </summary>
        <div class="context-doc-content">
          ${renderCodeCard(document.fileName, document.content, "md", "context", document.enabled ? "enabled" : "disabled")}
        </div>
      </details>
    </article>
  `;
}

function renderContextControl(control) {
  return `
    <article class="control-card">
      <div class="meta">${escapeHtml(control.group ?? "general")}</div>
      <h4 class="task-name">${escapeHtml(control.label)}</h4>
      <p class="meta">${escapeHtml(control.description ?? "")}</p>
      ${renderControlInput(control)}
    </article>
  `;
}

function renderIntegrationCard(integration) {
  return `
    <button class="integration-card ${integration.id === state.selectedIntegrationId ? "is-selected" : ""}" data-integration-id="${escapeHtml(integration.id)}">
      <div class="integration-head">
        <span class="logo-mark">${renderIntegrationLogo(integration.type, integration.name)}</span>
        <div>
          <h4 class="integration-name">${escapeHtml(integration.name)}</h4>
          <div class="meta">${escapeHtml(integration.type)} · ${integration.enabled ? "enabled" : "disabled"}</div>
        </div>
      </div>
      <div class="meta-row">
        <div class="meta">${escapeHtml(renderIntegrationMeta(integration))}</div>
      </div>
    </button>
  `;
}

function renderIntegrationForm(selected, fallbackType) {
  const type = selected?.type ?? fallbackType;
  const settings = selected?.settings ?? {};
  return `
    <form class="integration-form" data-form="integration">
      <input type="hidden" name="id" value="${escapeHtml(selected?.id ?? "")}">
      <div class="integration-preview">
        <span class="logo-mark logo-mark-large">${renderIntegrationLogo(type, type)}</span>
        <div>
          <h4 class="integration-name">${escapeHtml(selected?.name ?? `NEW ${type.toUpperCase()}`)}</h4>
          <div class="meta">${escapeHtml(type)} integration asset preview</div>
        </div>
      </div>
      <div class="form-row">
        <label class="field">
          <span>Name</span>
          <input name="name" value="${escapeHtml(selected?.name ?? "")}" placeholder="Ops Slack">
        </label>
        <label class="field">
          <span>Type</span>
          ${renderCustomSelect({
            name: "type",
            value: type,
            mode: "integration-type",
            options: ["slack", "telegram", "signal", "discord", "webhook"].map((candidate) => ({
              value: candidate,
              label: candidate.toUpperCase(),
            })),
          })}
        </label>
      </div>
      <div class="form-row">
        ${renderIntegrationField(type, settings)}
      </div>
      <div class="form-row">
        <label class="field">
          <span>Notes</span>
          <textarea name="notes">${escapeHtml(selected?.notes ?? "")}</textarea>
        </label>
        <label class="field">
          <span>Enabled</span>
          <label class="switch">
            <input type="checkbox" name="enabled" ${selected ? (selected.enabled ? "checked" : "") : "checked"}>
            <span class="switch-track"></span>
          </label>
        </label>
      </div>
      <button class="solid-button" type="submit">Save Integration</button>
    </form>
  `;
}

function renderStatCard(label, value) {
  return `
    <article class="stat-card">
      <div class="meta">${label}</div>
      <strong>${value}</strong>
    </article>
  `;
}

function renderHistoryItem(item) {
  return `
    <article class="history-item">
      <div class="meta">${formatTimestamp(item.timestamp)} · <span class="status-${item.kind === "failure" ? "failed" : item.kind === "complete" ? "completed" : item.kind === "replan" ? "replanning" : "running"}">${escapeHtml(item.kind)}</span></div>
      <div>${escapeHtml(item.message)}</div>
    </article>
  `;
}

function renderCodeCard(fileName, source, language, caption, subtitle = "") {
  return `
    <article class="code-card">
      <div class="code-caption">
        <div>
          <strong>${escapeHtml(fileName)}</strong>
          <div class="meta">${escapeHtml(caption)}${subtitle ? ` · ${escapeHtml(subtitle)}` : ""}</div>
        </div>
        <span class="language-tag">${escapeHtml(language)}</span>
      </div>
      <pre class="code-block"><code>${highlightCode(source, language)}</code></pre>
    </article>
  `;
}

function renderControlInput(control) {
  switch (control.type) {
    case "boolean":
      return `
        <label class="switch">
          <input type="checkbox" data-context-control="${escapeHtml(control.id)}" data-control-type="boolean" ${control.value === true ? "checked" : ""}>
          <span class="switch-track"></span>
        </label>
      `;
    case "enum":
      return renderCustomSelect({
        value: String(control.value ?? ""),
        mode: "context-enum",
        contextControl: control.id,
        options: (control.options ?? []).map((option) => ({
          value: option,
          label: option,
        })),
      });
    case "number":
      return `
        <label class="field">
          <input type="number" data-context-control="${escapeHtml(control.id)}" data-control-type="number" value="${escapeHtml(control.value)}">
        </label>
      `;
    case "string":
    default:
      return `
        <label class="field">
          <input type="text" data-context-control="${escapeHtml(control.id)}" data-control-type="string" value="${escapeHtml(control.value)}">
        </label>
      `;
  }
}

function renderIntegrationField(type, settings) {
  switch (type) {
    case "slack":
      return `
        <label class="field">
          <span>Channel</span>
          <input name="channel" value="${escapeHtml(settings.channel ?? "")}" placeholder="#agent-ops">
        </label>
        <label class="field">
          <span>Bot Token Env</span>
          <input name="secretEnv" value="${escapeHtml(settings.botTokenEnv ?? "")}" placeholder="SLACK_BOT_TOKEN">
        </label>
      `;
    case "telegram":
      return `
        <label class="field">
          <span>Chat ID</span>
          <input name="channel" value="${escapeHtml(settings.chatId ?? "")}" placeholder="123456789">
        </label>
        <label class="field">
          <span>Bot Token Env</span>
          <input name="secretEnv" value="${escapeHtml(settings.botTokenEnv ?? "")}" placeholder="TELEGRAM_BOT_TOKEN">
        </label>
      `;
    case "discord":
      return `
        <label class="field">
          <span>Channel Label</span>
          <input name="channel" value="${escapeHtml(settings.channel ?? "")}" placeholder="eng-alerts">
        </label>
        <label class="field">
          <span>Webhook Env</span>
          <input name="secretEnv" value="${escapeHtml(settings.webhookEnv ?? settings.urlEnv ?? "")}" placeholder="DISCORD_WEBHOOK_URL">
        </label>
      `;
    case "signal":
      return `
        <label class="field">
          <span>Recipient</span>
          <input name="channel" value="${escapeHtml(settings.recipient ?? "")}" placeholder="+15551234567">
        </label>
        <label class="field">
          <span>Bridge Env</span>
          <input name="secretEnv" value="${escapeHtml(settings.bridgeEnv ?? "")}" placeholder="SIGNAL_BRIDGE_URL">
        </label>
      `;
    case "webhook":
    default:
      return `
        <label class="field">
          <span>Route Label</span>
          <input name="channel" value="${escapeHtml(settings.channel ?? "")}" placeholder="ops-room">
        </label>
        <label class="field">
          <span>Webhook Env</span>
          <input name="secretEnv" value="${escapeHtml(settings.urlEnv ?? "")}" placeholder="OPS_WEBHOOK_URL">
        </label>
      `;
  }
}

function renderCustomSelect({ name = "", value = "", mode = "", options = [], contextControl = "" }) {
  const selected = options.find((option) => option.value === value) ?? options[0] ?? { value: "", label: "Select" };

  return `
    <div class="custom-select" data-custom-select data-select-mode="${escapeHtml(mode)}"${contextControl ? ` data-context-control="${escapeHtml(contextControl)}"` : ""}>
      ${name ? `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">` : ""}
      <details>
        <summary>
          <span>${escapeHtml(selected.label)}</span>
          <span class="custom-select-caret">▾</span>
        </summary>
        <div class="custom-select-menu">
          ${options.map((option) => `
            <button
              type="button"
              class="custom-select-option ${option.value === value ? "is-selected" : ""}"
              data-select-option
              data-value="${escapeHtml(option.value)}"
            >
              ${escapeHtml(option.label)}
            </button>
          `).join("")}
        </div>
      </details>
    </div>
  `;
}

async function ensureTaskLoaded(taskId) {
  if (state.taskCache.has(taskId)) {
    return state.taskCache.get(taskId);
  }

  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`);
  const detail = response.ok ? await response.json() : null;

  if (detail) {
    state.taskCache.set(taskId, detail);
  }

  renderApp();
  return detail;
}

function getSelectedTask() {
  if (!state.selectedTaskId) {
    return null;
  }

  void ensureTaskLoaded(state.selectedTaskId);
  return state.overview.runs.find((task) => task.runId === state.selectedTaskId) ?? null;
}

function getCachedTask(taskId) {
  return taskId ? state.taskCache.get(taskId) ?? null : null;
}

function buildChatThreads() {
  const messages = state.overview.recentMessages;
  const taskThreads = state.overview.runs.map((task) => ({
    id: task.runId,
    label: task.title,
    subtitle: `${task.status} · ${task.executionMode}`,
    messageCount: messages.filter((message) => message.runId === task.runId).length,
  }));

  return [
    {
      id: "general",
      label: "General",
      subtitle: "dashboard operator channel",
      messageCount: messages.filter((message) => !message.runId).length,
    },
    ...taskThreads,
  ];
}

function getThreadMessages(threadId) {
  const messages = [...state.overview.recentMessages].reverse();
  return threadId === "general"
    ? messages.filter((message) => !message.runId)
    : messages.filter((message) => message.runId === threadId);
}

async function updateContextState(payload) {
  state.contextSaving = true;
  renderApp();

  await fetch("/api/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });

  await refreshOverview();
  state.contextSaving = false;
  renderApp();
}

function buildIntegrationSettings(type, formData) {
  const channel = String(formData.get("channel") ?? "").trim();
  const secretEnv = String(formData.get("secretEnv") ?? "").trim();

  switch (type) {
    case "slack":
      return { channel, botTokenEnv: secretEnv };
    case "telegram":
      return { chatId: channel, botTokenEnv: secretEnv };
    case "discord":
      return { channel, webhookEnv: secretEnv };
    case "signal":
      return { recipient: channel, bridgeEnv: secretEnv };
    case "webhook":
    default:
      return { channel, urlEnv: secretEnv };
  }
}

function buildQuickTaskRequest() {
  const id = `quick-task-${Math.random().toString(16).slice(2, 10)}`;
  return {
    id,
    title: "Dashboard quick task",
    description: "Spin up a lightweight REST endpoint task from the operator console.",
    taskType: "feature",
    targetDirectory: `tmp/dashboard-runs/${id}`,
    executionMode: "dry_run",
    capabilities: {
      requiresApi: true,
      endpointCount: 1,
      requiresPersistence: false,
      hasExistingDatabase: false,
      changesCode: true,
      touchesSecuritySurface: true,
    },
  };
}

function renderMetricChip(label, value) {
  return `<span class="metric-chip"><span class="muted">${label}</span><strong>${value}</strong></span>`;
}

function renderIntegrationMeta(integration) {
  switch (integration.type) {
    case "slack":
      return `${integration.settings.channel ?? "channel?"} · env ${integration.settings.botTokenEnv ?? "missing"}`;
    case "telegram":
      return `${integration.settings.chatId ?? "chat?"} · env ${integration.settings.botTokenEnv ?? "missing"}`;
    case "discord":
      return `${integration.settings.channel ?? "channel?"} · env ${integration.settings.webhookEnv ?? integration.settings.urlEnv ?? "missing"}`;
    case "signal":
      return `${integration.settings.recipient ?? "recipient?"} · env ${integration.settings.bridgeEnv ?? "missing"}`;
    case "webhook":
    default:
      return `${integration.settings.channel ?? "route?"} · env ${integration.settings.urlEnv ?? "missing"}`;
  }
}

function renderIntegrationLogo(type, label) {
  return `<img src="${integrationAssetPath(type)}" alt="${escapeHtml(label)} logo" loading="lazy">`;
}

function pageTitle(page) {
  switch (page) {
    case "chat":
      return "CHAT";
    case "context":
      return "CONTEXT";
    case "integrations":
      return "INTEGRATIONS";
    case "tasks":
    default:
      return "TASKS";
  }
}

function integrationAssetPath(type) {
  return `/assets/integrations/${type}.svg`;
}

function readControlInputValue(target, type) {
  if (type === "boolean" && target instanceof HTMLInputElement) {
    return target.checked;
  }

  if (type === "number" && target instanceof HTMLInputElement) {
    return Number(target.value);
  }

  if ((type === "enum" || type === "string") && (target instanceof HTMLSelectElement || target instanceof HTMLInputElement)) {
    return target.value;
  }

  return "";
}

function detectLanguage(fileName) {
  if (fileName.endsWith(".json")) {
    return "json";
  }

  if (fileName.endsWith(".ts") || fileName.endsWith(".tsx") || fileName.endsWith(".js") || fileName.endsWith(".jsx")) {
    return "ts";
  }

  if (fileName.endsWith(".md")) {
    return "md";
  }

  return "txt";
}

function highlightCode(source, language) {
  const escaped = escapeHtml(source);

  if (language === "json") {
    return escaped
      .replace(/(&quot;[^&]+&quot;)(\s*:)/g, '<span class="tok-property">$1</span><span class="tok-punctuation">$2</span>')
      .replace(/&quot;([^&]|&amp;)+&quot;/g, '<span class="tok-string">$&</span>')
      .replace(/\b(true|false)\b/g, '<span class="tok-boolean">$1</span>')
      .replace(/\bnull\b/g, '<span class="tok-null">null</span>')
      .replace(/\b-?\d+(\.\d+)?\b/g, '<span class="tok-number">$&</span>');
  }

  if (language === "ts") {
    return escaped
      .replace(/(\/\/.*)$/gm, '<span class="tok-comment">$1</span>')
      .replace(/\b(import|from|export|function|const|let|return|if|else|await|async|new|interface|type|switch|case|break|default|try|catch|throw)\b/g, '<span class="tok-keyword">$1</span>')
      .replace(/&quot;([^&]|&amp;)+&quot;/g, '<span class="tok-string">$&</span>')
      .replace(/\b(true|false)\b/g, '<span class="tok-boolean">$1</span>')
      .replace(/\b-?\d+(\.\d+)?\b/g, '<span class="tok-number">$&</span>')
      .replace(/([{}()[\];,.])/g, '<span class="tok-punctuation">$1</span>');
  }

  return escaped;
}

function renderEmpty(message) {
  return `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function formatTimestamp(value) {
  if (!value || value === new Date(0).toISOString()) {
    return "n/a";
  }

  return new Date(value).toLocaleString();
}

function formatDuration(value) {
  if (!Number.isFinite(value) || value <= 0) {
    return "0 ms";
  }

  if (value >= 1000) {
    return `${(value / 1000).toFixed(2)} s`;
  }

  return `${Math.round(value)} ms`;
}

function formatInteger(value) {
  return Number(value ?? 0).toLocaleString();
}

function percent(value) {
  return `${Math.round((value ?? 0) * 100)}%`;
}

function totalSteps(stepCounts) {
  return Object.values(stepCounts).reduce((sum, count) => sum + count, 0);
}

function createEmptyMetrics() {
  return {
    totalTasks: 0,
    activeTasks: 0,
    completedTasks: 0,
    failedTasks: 0,
    successRate: 0,
    averageDurationMs: 0,
    totalMessages: 0,
    taskLinkedMessages: 0,
    totalDecisionEvaluations: 0,
    totalHistoryEvents: 0,
    activeSubscribers: 0,
    agentUsage: {
      plannerOutputs: 0,
      builderOutputs: 0,
      testerOutputs: 0,
      reviewerOutputs: 0,
    },
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
