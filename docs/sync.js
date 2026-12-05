// Manual sync: runs the "Sync Footbar" GitHub Actions workflow from the site and follows it
// until the new data is published. Needs a fine-grained GitHub token (this repository only,
// Actions: read and write) that the owner pastes once in Configurações. The token stays in
// this browser's localStorage and is only sent to api.github.com; the site never ships one.
(function () {
  const WORKFLOW = "sync.yml";
  const KEY = "github-token";
  // owner/repo from the GitHub Pages address (owner.github.io/repo/), else this project's.
  const REPO = location.hostname.endsWith(".github.io") && location.pathname.split("/")[1]
    ? `${location.hostname.split(".")[0]}/${location.pathname.split("/")[1]}`
    : "DiegoHMM/footbar_stats";
  const API = `https://api.github.com/repos/${REPO}`;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let running = false;

  const token = () => store.get(KEY);

  async function gh(path, { method = "GET", body, auth = token() } = {}) {
    const res = await fetch(API + path, {
      method,
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: `Bearer ${auth}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  // Plain-language reason for a failed GitHub call.
  function explain(e) {
    if (e.status === 401) return "O GitHub recusou o token: ele expirou ou foi revogado. Remova e cole um novo.";
    if (e.status === 403) return "O token não tem a permissão Actions: Read and write neste repositório.";
    if (e.status === 404) return `O token não tem acesso ao repositório ${REPO}.`;
    if (e.status === 422) return "O GitHub não aceitou o pedido (o workflow pode estar desativado em Actions).";
    if (e.status) return `O GitHub respondeu com erro (${e.message}). Tente de novo em instantes.`;
    return "Sem conexão com o GitHub. Verifique a internet e tente de novo.";
  }

  function setStatus(text, kind = "") {
    $("sync-status").textContent = text;
    $("sync-status").className = `sync-status ${kind}`;
  }

  function setRunning(on) {
    running = on;
    $("sync-run").disabled = on;
    $("sync-run").textContent = on ? "Sincronizando…" : "Sincronizar agora";
    $("sync-quick").classList.toggle("spinning", on);
    $("sync-quick").disabled = on;
  }

  function refreshUi() {
    const has = !!token();
    $("sync-setup").hidden = has;
    $("sync-ready").hidden = !has;
    $("sync-quick").hidden = !has;
    $("sync-repo-name").textContent = REPO.split("/")[1];
    const last = store.get("sync-last");
    if (has && !running && !$("sync-status").textContent && last) {
      setStatus(`Última sincronização manual: ${new Date(last).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.`);
    }
  }

  async function saveToken() {
    const value = $("sync-token").value.trim();
    if (!value) return;
    $("sync-save").disabled = true;
    try {
      // Checks the token can see the workflow before keeping it.
      await gh(`/actions/workflows/${WORKFLOW}`, { auth: value });
      store.set(KEY, value);
      $("sync-token").value = "";
      setStatus("Token salvo. Agora é só tocar em Sincronizar.", "ok");
    } catch (e) {
      alert(e.status === 401 ? "O GitHub não reconheceu esse token. Confira se ele foi copiado inteiro." : explain(e));
    } finally {
      $("sync-save").disabled = false;
      refreshUi();
    }
  }

  function forgetToken() {
    try { localStorage.removeItem(KEY); } catch { /* storage blocked */ }
    setStatus("");
    refreshUi();
  }

  // The run this dispatch created: the newest manual run started after `since`.
  async function findRun(since) {
    for (let i = 0; i < 24; i++) {  // up to ~2 min for GitHub to queue it
      await sleep(5000);
      const { workflow_runs: runs } = await gh(`/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=5`);
      const run = runs.find(r => new Date(r.created_at).getTime() >= since - 15000);
      if (run) return run;
    }
    throw Object.assign(new Error("not found"), { status: 0, notFound: true });
  }

  async function runSync() {
    if (running || !token()) return;
    setRunning(true);
    try {
      setStatus("Pedindo a sincronização ao GitHub…");
      const since = Date.now();
      await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: "POST", body: { ref: "main" } });
      setStatus("Na fila do GitHub Actions…");
      let run = await findRun(since);

      // Follow the jobs: "sync" fetches from Footbar, "deploy / …" publishes the site.
      let jobs = [];
      while (run.status !== "completed") {
        await sleep(5000);
        run = await gh(`/actions/runs/${run.id}`);
        jobs = (await gh(`/actions/runs/${run.id}/jobs`)).jobs;
        const active = jobs.find(j => j.status === "in_progress");
        if (run.status === "queued" || !active) setStatus("Na fila do GitHub Actions…");
        else if (active.name.startsWith("deploy")) setStatus("Sessões novas encontradas. Publicando o site…");
        else setStatus("Buscando sessões na Footbar…");
      }
      store.set("sync-last", new Date().toISOString());

      if (run.conclusion !== "success") {
        setStatus("A sincronização falhou. ", "error");
        const a = document.createElement("a");
        a.href = run.html_url; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Ver o log no GitHub";
        $("sync-status").append(a);
        return;
      }
      const published = jobs.some(j => j.name.startsWith("deploy") && j.conclusion === "success");
      if (!published) { setStatus("Tudo em dia: nenhuma sessão nova na Footbar.", "ok"); return; }

      // GitHub Pages can take a few seconds to serve the new files.
      setStatus("Pronto! Carregando os dados novos…", "ok");
      await sleep(8000);
      location.reload();
    } catch (e) {
      setStatus(e.notFound
        ? "O GitHub não iniciou a sincronização a tempo. Veja em Actions → Sync Footbar."
        : explain(e), "error");
    } finally {
      setRunning(false);
    }
  }

  $("sync-save").addEventListener("click", saveToken);
  $("sync-token").addEventListener("keydown", e => { if (e.key === "Enter") saveToken(); });
  $("sync-forget").addEventListener("click", forgetToken);
  $("sync-run").addEventListener("click", runSync);
  $("sync-quick").addEventListener("click", () => { $("settings-dlg").showModal(); runSync(); });
  refreshUi();
})();
