(function () {
  const config = window.DASHBOARD_CONFIG || {};
  const requiredHeaders = {
    qa: ["Agent", "Ticket ID", "Date", "QA Score"],
    csat: ["Conversation rating", "Conversation ID"],
    cx: ["CX Score rating", "Conversation ID", "CX Score explanation"],
    reference: ["Ticket ID", "RCA Category", "RCA Subcategory"],
  };
  const intercomTemplate =
    (config.intercomUrlTemplate || "").trim() ||
    "https://app.intercom.com/a/inbox/fnfjgdmz/inbox/team/2813939/conversation/{id}?view=List";

  const state = {
    dataset: null,
    filters: {
      startDate: "",
      endDate: "",
      issue: "all",
      search: "",
      annotatedOnly: false,
    },
    detailCategory: null,
  };

  const els = {
    importJson: document.getElementById("importJson"),
    qaFile: document.getElementById("qaFile"),
    csatFile: document.getElementById("csatFile"),
    cxFile: document.getElementById("cxFile"),
    referenceFile: document.getElementById("referenceFile"),
    processUploads: document.getElementById("processUploads"),
    clearSession: document.getElementById("clearSession"),
    exportJson: document.getElementById("exportJson"),
    uploadStatus: document.getElementById("uploadStatus"),
    uploadErrors: document.getElementById("uploadErrors"),
    dashboardShell: document.getElementById("dashboardShell"),
    emptyState: document.getElementById("emptyState"),
    coverageValue: document.getElementById("coverageValue"),
    coverageHint: document.getElementById("coverageHint"),
    updatedValue: document.getElementById("updatedValue"),
    rangeValue: document.getElementById("rangeValue"),
    startDate: document.getElementById("startDate"),
    endDate: document.getElementById("endDate"),
    issueFilter: document.getElementById("issueFilter"),
    searchInput: document.getElementById("searchInput"),
    annotatedOnlyToggle: document.getElementById("annotatedOnlyToggle"),
    resetFilters: document.getElementById("resetFilters"),
    kpiGrid: document.getElementById("kpiGrid"),
    trendChart: document.getElementById("trendChart"),
    distributionChart: document.getElementById("distributionChart"),
    rcaTable: document.getElementById("rcaTable"),
    patternGrid: document.getElementById("patternGrid"),
    resultsCount: document.getElementById("resultsCount"),
    ticketTableBody: document.getElementById("ticketTableBody"),
    detailPanel: document.getElementById("detailPanel"),
    detailTitle: document.getElementById("detailTitle"),
    detailSubtitle: document.getElementById("detailSubtitle"),
    detailKpis: document.getElementById("detailKpis"),
    detailCards: document.getElementById("detailCards"),
    closeDetail: document.getElementById("closeDetail"),
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function formatNumber(value) {
    return new Intl.NumberFormat("en-US").format(value);
  }

  function formatPercent(value, digits = 0) {
    return `${value.toFixed(digits)}%`;
  }

  function formatDate(isoDate) {
    const date = new Date(`${isoDate}T00:00:00`);
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(date);
  }

  function formatScore(value, metric) {
    if (value === null || value === undefined) {
      return "Missing";
    }
    return metric === "qa" ? `${value.toFixed(1)}%` : `${value.toFixed(0)}`;
  }

  function scoreChip(value, bucket, metric) {
    const classes = bucket ? `score-chip chip-${bucket.toLowerCase()}` : "score-chip chip-missing";
    return `<span class="${classes}">${formatScore(value, metric)}</span>`;
  }

  function resolveIntercomLink(ticketId, rawLink) {
    const expected = intercomTemplate.replace("{id}", encodeURIComponent(ticketId));
    const link = String(rawLink || "").trim();

    if (!link || link.toUpperCase() === "LINK" || link === ticketId) {
      return expected;
    }
    if (/^https?:\/\//i.test(link)) {
      return link.includes(`/conversation/${ticketId}`) ? link : expected;
    }
    if (/^\d+$/.test(link)) {
      return intercomTemplate.replace("{id}", encodeURIComponent(link));
    }
    return expected;
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let value = "";
    let inQuotes = false;

    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      const next = text[index + 1];

      if (char === '"') {
        if (inQuotes && next === '"') {
          value += '"';
          index += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === "," && !inQuotes) {
        row.push(value);
        value = "";
      } else if ((char === "\n" || char === "\r") && !inQuotes) {
        if (char === "\r" && next === "\n") {
          index += 1;
        }
        row.push(value);
        value = "";
        if (row.some((cell) => cell !== "")) {
          rows.push(row);
        }
        row = [];
      } else {
        value += char;
      }
    }

    if (value !== "" || row.length) {
      row.push(value);
      if (row.some((cell) => cell !== "")) {
        rows.push(row);
      }
    }

    if (!rows.length) {
      return [];
    }

    const headers = rows[0].map((header) => header.trim());
    return rows.slice(1).map((cells) => {
      const record = {};
      headers.forEach((header, index) => {
        record[header] = (cells[index] || "").trim();
      });
      return record;
    });
  }

  function requireHeaders(rows, type) {
    if (!rows.length) {
      throw new Error(`The ${type} file is empty.`);
    }
    const headers = Object.keys(rows[0]);
    const missing = requiredHeaders[type].filter((header) => !headers.includes(header));
    if (missing.length) {
      throw new Error(`The ${type} file is missing required columns: ${missing.join(", ")}`);
    }
  }

  function normalizeText(value) {
    return String(value || "").trim();
  }

  function parsePercent(value) {
    return Number.parseFloat(normalizeText(value).replace("%", ""));
  }

  function parseScore(value) {
    const normalized = normalizeText(value);
    return normalized ? Number.parseFloat(normalized) : null;
  }

  function parseDateToIso(value) {
    const normalized = normalizeText(value);
    const [month, day, year] = normalized.split("/");
    if (!month || !day || !year) {
      throw new Error(`Invalid date value "${value}" in QA file.`);
    }
    return `${year.padStart(4, "20").slice(-4)}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  function qaBucket(score) {
    return score >= 90 ? "High" : "Low";
  }

  function ratingBucket(score) {
    return score >= 4 ? "High" : "Low";
  }

  function deriveIssueLabel(category, subcategory, qaValue, csatValue, cxValue) {
    if (category && category !== "Unmapped complete record" && category !== "Other / unclear") {
      return `${category} / ${subcategory || "General"}`;
    }

    const low = [];
    if (qaValue === "Low") {
      low.push("QA");
    }
    if (csatValue === "Low") {
      low.push("CSAT");
    }
    if (cxValue === "Low") {
      low.push("CX");
    }
    return low.length ? `Low ${low.join(" + ")}` : "Other / unclear";
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
      reader.readAsText(file);
    });
  }

  function chooseQaRow(rows) {
    return [...rows].sort((left, right) => {
      const scoreDelta = parsePercent(left["QA Score"]) - parsePercent(right["QA Score"]);
      if (scoreDelta !== 0) {
        return scoreDelta;
      }
      return parseDateToIso(left.Date).localeCompare(parseDateToIso(right.Date));
    })[0];
  }

  function chooseCsatRow(rows) {
    return [...rows].sort((left, right) => {
      const ratingDelta = Number.parseFloat(left["Conversation rating"]) - Number.parseFloat(right["Conversation rating"]);
      if (ratingDelta !== 0) {
        return ratingDelta;
      }
      const leftType = normalizeText(left["Agent rated type"]) === "Teammate" ? 0 : 1;
      const rightType = normalizeText(right["Agent rated type"]) === "Teammate" ? 0 : 1;
      return leftType - rightType;
    })[0];
  }

  function chooseCxRow(rows) {
    return [...rows].sort(
      (left, right) =>
        Number.parseFloat(left["CX Score rating"] || "999") - Number.parseFloat(right["CX Score rating"] || "999")
    )[0];
  }

  function groupBy(rows, key) {
    const grouped = new Map();
    rows.forEach((row) => {
      const groupKey = normalizeText(row[key]);
      if (!groupKey) {
        return;
      }
      if (!grouped.has(groupKey)) {
        grouped.set(groupKey, []);
      }
      grouped.get(groupKey).push(row);
    });
    return grouped;
  }

  function buildDatasetFromRows({ qaRows, csatRows, cxRows, referenceRows }) {
    requireHeaders(qaRows, "qa");
    requireHeaders(csatRows, "csat");
    requireHeaders(cxRows, "cx");
    if (referenceRows.length) {
      requireHeaders(referenceRows, "reference");
    }

    const qaById = groupBy(qaRows, "Ticket ID");
    const csatById = groupBy(csatRows, "Conversation ID");
    const cxById = groupBy(cxRows, "Conversation ID");
    const referenceById = new Map(referenceRows.map((row) => [normalizeText(row["Ticket ID"]), row]));
    const tickets = [];

    qaById.forEach((qaGroup, ticketId) => {
      const csatGroup = csatById.get(ticketId);
      const cxGroup = cxById.get(ticketId);

      // Strict complete-match rule: only records present in QA, CSAT, and CX
      // with the same ticket/conversation ID are allowed into the combined dataset.
      if (!csatGroup || !cxGroup) {
        return;
      }

      const qaRow = chooseQaRow(qaGroup);
      const csatRow = chooseCsatRow(csatGroup);
      const cxRow = chooseCxRow(cxGroup);
      const referenceRow = referenceById.get(ticketId) || {};

      const qaScore = parsePercent(qaRow["QA Score"]);
      const csatScore = parseScore(csatRow["Conversation rating"]);
      const cxScore = parseScore(cxRow["CX Score rating"]);
      if (Number.isNaN(qaScore) || csatScore === null || cxScore === null || Number.isNaN(csatScore) || Number.isNaN(cxScore)) {
        return;
      }

      const qaValue = qaBucket(qaScore);
      const csatValue = ratingBucket(csatScore);
      const cxValue = ratingBucket(cxScore);
      const rcaCategory = normalizeText(referenceRow["RCA Category"]) || "Unmapped complete record";
      const rcaSubcategory = normalizeText(referenceRow["RCA Subcategory"]) || "Needs RCA mapping";

      tickets.push({
        ticketId,
        dateISO: parseDateToIso(qaRow.Date),
        dateLabel: formatDate(parseDateToIso(qaRow.Date)),
        qaScore,
        qaBucket: qaValue,
        csatScore,
        csatBucket: csatValue,
        cxScore,
        cxBucket: cxValue,
        userLabel: "Customer",
        agentLabel: "Agent",
        intercomLink: resolveIntercomLink(ticketId, referenceRow.LINK),
        pattern: normalizeText(referenceRow.Pattern),
        meaning: normalizeText(referenceRow.Meaning),
        action: normalizeText(referenceRow.Action),
        comments: normalizeText(referenceRow.Comments),
        rcaCategory,
        rcaSubcategory,
        issueLabel: deriveIssueLabel(rcaCategory, rcaSubcategory, qaValue, csatValue, cxValue),
        annotationSource: referenceById.has(ticketId) ? "reference" : "derived",
        csatRemarks: csatGroup
          .map((row) => normalizeText(row["Conversation rating remark"]))
          .filter(Boolean),
        cxReasons: normalizeText(cxRow["CX Score reasons"]),
        cxExplanation: normalizeText(cxRow["CX Score explanation"]),
        isComplete: true,
      });
    });

    tickets.sort((left, right) => {
      const dateDelta = right.dateISO.localeCompare(left.dateISO);
      if (dateDelta !== 0) {
        return dateDelta;
      }
      return right.ticketId.localeCompare(left.ticketId);
    });

    const dateValues = tickets.map((ticket) => ticket.dateISO);
    const qaScores = tickets.map((ticket) => ticket.qaScore);
    const csatScores = tickets.map((ticket) => ticket.csatScore);
    const cxScores = tickets.map((ticket) => ticket.cxScore);

    return {
      summary: {
        generatedAt: new Date().toISOString(),
        dateRange: {
          min: dateValues.length ? dateValues.reduce((min, value) => (value < min ? value : min)) : "",
          max: dateValues.length ? dateValues.reduce((max, value) => (value > max ? value : max)) : "",
        },
        counts: {
          completeTickets: tickets.length,
          annotatedTickets: tickets.filter((ticket) => ticket.annotationSource === "reference").length,
          unmappedTickets: tickets.filter((ticket) => ticket.annotationSource !== "reference").length,
          lowQa: tickets.filter((ticket) => ticket.qaBucket === "Low").length,
          lowCsat: tickets.filter((ticket) => ticket.csatBucket === "Low").length,
          lowCx: tickets.filter((ticket) => ticket.cxBucket === "Low").length,
        },
        averages: {
          qa: qaScores.length ? qaScores.reduce((sum, value) => sum + value, 0) / qaScores.length : null,
          csat: csatScores.length ? csatScores.reduce((sum, value) => sum + value, 0) / csatScores.length : null,
          cx: cxScores.length ? cxScores.reduce((sum, value) => sum + value, 0) / cxScores.length : null,
        },
      },
      tickets,
    };
  }

  async function processCsvUploads() {
    const qaFile = els.qaFile.files[0];
    const csatFile = els.csatFile.files[0];
    const cxFile = els.cxFile.files[0];
    const referenceFile = els.referenceFile.files[0];

    if (!qaFile || !csatFile || !cxFile) {
      throw new Error("Upload `qa.csv`, `csat.csv`, and `cx.csv` before processing. `dashboard_reference.csv` is recommended for RCA mapping.");
    }

    const [qaText, csatText, cxText, referenceText] = await Promise.all([
      readFileAsText(qaFile),
      readFileAsText(csatFile),
      readFileAsText(cxFile),
      referenceFile ? readFileAsText(referenceFile) : Promise.resolve(""),
    ]);

    return buildDatasetFromRows({
      qaRows: parseCSV(qaText),
      csatRows: parseCSV(csatText),
      cxRows: parseCSV(cxText),
      referenceRows: referenceText ? parseCSV(referenceText) : [],
    });
  }

  async function processJsonImport() {
    const file = els.importJson.files[0];
    if (!file) {
      return null;
    }
    const text = await readFileAsText(file);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error("The JSON import file is not valid JSON.");
    }
    if (!parsed || !parsed.summary || !Array.isArray(parsed.tickets)) {
      throw new Error("The JSON import file is missing `summary` or `tickets`.");
    }
    return parsed;
  }

  function showStatus(message, errors = []) {
    els.uploadStatus.textContent = message;
    els.uploadErrors.innerHTML = errors.length
      ? `<ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join("")}</ul>`
      : "";
  }

  function populateIssueFilter(dataset) {
    const categories = [...new Set(dataset.tickets.map((ticket) => ticket.rcaCategory))].sort((left, right) =>
      left.localeCompare(right)
    );
    els.issueFilter.innerHTML = ['<option value="all">All issues</option>']
      .concat(categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`))
      .join("");
  }

  function syncControls() {
    const { filters, dataset } = state;
    if (!dataset) {
      return;
    }
    els.startDate.value = filters.startDate || dataset.summary.dateRange.min;
    els.endDate.value = filters.endDate || dataset.summary.dateRange.max;
    els.issueFilter.value = filters.issue;
    els.searchInput.value = filters.search;
    els.annotatedOnlyToggle.textContent = `Reference RCA only: ${filters.annotatedOnly ? "On" : "Off"}`;
  }

  function filteredTickets() {
    if (!state.dataset) {
      return [];
    }
    const query = state.filters.search.trim().toLowerCase();
    return state.dataset.tickets.filter((ticket) => {
      if (ticket.dateISO < state.filters.startDate || ticket.dateISO > state.filters.endDate) {
        return false;
      }
      if (state.filters.issue !== "all" && ticket.rcaCategory !== state.filters.issue) {
        return false;
      }
      if (state.filters.annotatedOnly && ticket.annotationSource !== "reference") {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        ticket.ticketId,
        ticket.rcaCategory,
        ticket.rcaSubcategory,
        ticket.issueLabel,
        ticket.pattern,
        ticket.meaning,
        ticket.action,
        ticket.comments,
        ticket.cxReasons,
        ticket.cxExplanation,
        ...(ticket.csatRemarks || []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  function average(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }

  function renderMeta(dataset) {
    const generatedAt = new Date(dataset.summary.generatedAt);
    els.coverageValue.textContent = formatNumber(dataset.summary.counts.completeTickets);
    els.coverageHint.textContent = `${dataset.summary.counts.annotatedTickets} reference-mapped tickets and ${dataset.summary.counts.unmappedTickets} derived tickets`;
    els.updatedValue.textContent = generatedAt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    els.rangeValue.textContent = `${formatDate(dataset.summary.dateRange.min)} to ${formatDate(dataset.summary.dateRange.max)}`;
  }

  function renderKpis(tickets) {
    const qaScores = tickets.map((ticket) => ticket.qaScore);
    const csatScores = tickets.map((ticket) => ticket.csatScore);
    const cxScores = tickets.map((ticket) => ticket.cxScore);
    const lowTotal = tickets.filter((ticket) => ticket.qaBucket === "Low" || ticket.csatBucket === "Low" || ticket.cxBucket === "Low").length;

    const kpis = [
      {
        label: "Complete records",
        value: formatNumber(tickets.length),
        note: "Only IDs present in QA, CSAT, and CX are included",
      },
      {
        label: "Average QA",
        value: qaScores.length ? formatScore(average(qaScores), "qa") : "Missing",
        note: `${formatNumber(tickets.filter((ticket) => ticket.qaBucket === "Low").length)} low QA tickets`,
      },
      {
        label: "Average CSAT",
        value: csatScores.length ? average(csatScores).toFixed(2) : "Missing",
        note: `${formatNumber(tickets.filter((ticket) => ticket.csatBucket === "Low").length)} low CSAT tickets`,
      },
      {
        label: "Average CX",
        value: cxScores.length ? average(cxScores).toFixed(2) : "Missing",
        note: `${formatNumber(tickets.filter((ticket) => ticket.cxBucket === "Low").length)} low CX tickets`,
      },
      {
        label: "Any low signal",
        value: formatNumber(lowTotal),
        note: `${tickets.length ? formatPercent((lowTotal / tickets.length) * 100, 0) : "0%"} of complete records`,
      },
    ];

    els.kpiGrid.innerHTML = kpis
      .map(
        (kpi) => `
          <article class="kpi-card">
            <p class="eyebrow">${escapeHtml(kpi.label)}</p>
            <strong>${escapeHtml(kpi.value)}</strong>
            <p>${escapeHtml(kpi.note)}</p>
          </article>
        `
      )
      .join("");
  }

  function renderTrendChart(tickets) {
    const grouped = new Map();
    tickets.forEach((ticket) => {
      if (!grouped.has(ticket.dateISO)) {
        grouped.set(ticket.dateISO, { total: 0, low: 0 });
      }
      const value = grouped.get(ticket.dateISO);
      value.total += 1;
      if (ticket.qaBucket === "Low" || ticket.csatBucket === "Low" || ticket.cxBucket === "Low") {
        value.low += 1;
      }
    });

    const entries = [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right));
    const max = Math.max(1, ...entries.map(([, item]) => item.total));

    els.trendChart.innerHTML = entries.length
      ? entries
          .map(([date, value]) => {
            const height = Math.max(10, Math.round((value.total / max) * 100));
            const lowShare = Math.round((value.low / value.total) * 100);
            return `
              <div class="trend-bar" title="${formatDate(date)}: ${value.total} complete tickets, ${value.low} with a low signal">
                <div class="trend-bar-track">
                  <div class="trend-bar-fill" style="height:${height}%;--low-share:${lowShare}%;"></div>
                </div>
                <span class="trend-bar-label">${date.slice(5)}</span>
              </div>
            `;
          })
          .join("")
      : '<p class="muted">No complete records match the current filter set.</p>';
  }

  function renderDistributionChart(tickets) {
    const metrics = [
      { key: "qaBucket", label: "QA" },
      { key: "csatBucket", label: "CSAT" },
      { key: "cxBucket", label: "CX" },
    ];

    els.distributionChart.innerHTML = metrics
      .map(({ key, label }) => {
        const high = tickets.filter((ticket) => ticket[key] === "High").length;
        const low = tickets.filter((ticket) => ticket[key] === "Low").length;
        const total = Math.max(1, tickets.length);
        return `
          <div class="distribution-row">
            <div class="distribution-meta">
              <strong>${label}</strong>
              <span>${high} high / ${low} low</span>
            </div>
            <div class="distribution-track">
              <div class="segment-high" style="width:${(high / total) * 100}%"></div>
              <div class="segment-low" style="width:${(low / total) * 100}%"></div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderPatternGrid(tickets) {
    const patterns = [
      {
        label: "Low in all three",
        note: "Highest-risk cluster across QA, CSAT, and CX",
        count: tickets.filter((ticket) => ticket.qaBucket === "Low" && ticket.csatBucket === "Low" && ticket.cxBucket === "Low").length,
      },
      {
        label: "Low QA only",
        note: "Quality risk without matching sentiment decline",
        count: tickets.filter((ticket) => ticket.qaBucket === "Low" && ticket.csatBucket === "High" && ticket.cxBucket === "High").length,
      },
      {
        label: "Low CSAT only",
        note: "Dissatisfaction not mirrored by QA or CX",
        count: tickets.filter((ticket) => ticket.qaBucket === "High" && ticket.csatBucket === "Low" && ticket.cxBucket === "High").length,
      },
      {
        label: "Low CX only",
        note: "Friction despite strong QA and CSAT",
        count: tickets.filter((ticket) => ticket.qaBucket === "High" && ticket.csatBucket === "High" && ticket.cxBucket === "Low").length,
      },
    ];

    els.patternGrid.innerHTML = patterns
      .map(
        (pattern) => `
          <article class="pattern-card">
            <div>
              <strong>${escapeHtml(pattern.label)}</strong>
              <p>${escapeHtml(pattern.note)}</p>
            </div>
            <div class="pattern-value">${formatNumber(pattern.count)}</div>
          </article>
        `
      )
      .join("");
  }

  function renderRcaTable(tickets) {
    const counts = new Map();
    tickets.forEach((ticket) => {
      counts.set(ticket.rcaCategory, (counts.get(ticket.rcaCategory) || 0) + 1);
    });

    const rows = [...counts.entries()].sort((left, right) => right[1] - left[1]).slice(0, 12);
    els.rcaTable.innerHTML = rows.length
      ? `
          <table class="rca-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  ([category, count]) => `
                    <tr>
                      <td><button class="rca-action" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button></td>
                      <td><button class="rca-action" data-category="${escapeHtml(category)}">${count}</button></td>
                    </tr>
                  `
                )
                .join("")}
            </tbody>
          </table>
        `
      : '<p class="muted">No RCA categories match the current filter set.</p>';
  }

  function renderTicketTable(tickets) {
    els.resultsCount.textContent = `${formatNumber(tickets.length)} complete records in the current view`;
    els.ticketTableBody.innerHTML = tickets.length
      ? tickets
          .map(
            (ticket) => `
              <tr>
                <td>${escapeHtml(ticket.dateLabel)}</td>
                <td>
                  <strong>${escapeHtml(ticket.ticketId)}</strong>
                  <div><span class="tag">${ticket.annotationSource === "reference" ? "Reference RCA" : "Derived RCA"}</span></div>
                </td>
                <td>${escapeHtml(ticket.userLabel)}</td>
                <td>${escapeHtml(ticket.agentLabel)}</td>
                <td>${scoreChip(ticket.qaScore, ticket.qaBucket, "qa")}</td>
                <td>${scoreChip(ticket.csatScore, ticket.csatBucket, "csat")}</td>
                <td>${scoreChip(ticket.cxScore, ticket.cxBucket, "cx")}</td>
                <td>
                  <button class="inline-rca-link" data-category="${escapeHtml(ticket.rcaCategory)}">${escapeHtml(ticket.rcaCategory)}</button>
                  <div class="muted">${escapeHtml(ticket.rcaSubcategory)}</div>
                </td>
                <td><a class="link-button" href="${escapeHtml(ticket.intercomLink)}" target="_blank" rel="noreferrer">Open Intercom</a></td>
              </tr>
            `
          )
          .join("")
      : '<tr><td colspan="9" class="muted">No complete records match the current filters.</td></tr>';
  }

  function detailTickets() {
    return filteredTickets().filter((ticket) => ticket.rcaCategory === state.detailCategory);
  }

  function renderDetailPanel() {
    if (!state.detailCategory) {
      els.detailPanel.hidden = true;
      return;
    }
    const tickets = detailTickets();
    const lowSignals = tickets.filter((ticket) => ticket.qaBucket === "Low" || ticket.csatBucket === "Low" || ticket.cxBucket === "Low").length;

    els.detailPanel.hidden = false;
    els.detailTitle.textContent = state.detailCategory;
    els.detailSubtitle.textContent = `${tickets.length} complete records for this RCA category`;
    els.detailKpis.innerHTML = [
      { label: "Records", value: tickets.length, note: "Complete QA + CSAT + CX matches only" },
      { label: "Low signals", value: lowSignals, note: "Any low QA, CSAT, or CX" },
      { label: "Reference mapped", value: tickets.filter((ticket) => ticket.annotationSource === "reference").length, note: "Rows present in dashboard reference" },
    ]
      .map(
        (kpi) => `
          <article class="mini-kpi">
            <span>${escapeHtml(kpi.label)}</span>
            <strong>${escapeHtml(String(kpi.value))}</strong>
            <p>${escapeHtml(kpi.note)}</p>
          </article>
        `
      )
      .join("");

    els.detailCards.innerHTML = tickets.length
      ? tickets
          .map(
            (ticket) => `
              <article class="detail-card">
                <div class="detail-header">
                  <div>
                    <p class="eyebrow">${escapeHtml(ticket.dateLabel)}</p>
                    <h3>${escapeHtml(ticket.ticketId)}</h3>
                  </div>
                  <a class="link-button" href="${escapeHtml(ticket.intercomLink)}" target="_blank" rel="noreferrer">Open Intercom</a>
                </div>
                <div class="detail-meta">
                  ${scoreChip(ticket.qaScore, ticket.qaBucket, "qa")}
                  ${scoreChip(ticket.csatScore, ticket.csatBucket, "csat")}
                  ${scoreChip(ticket.cxScore, ticket.cxBucket, "cx")}
                  <span class="tag">${escapeHtml(ticket.userLabel)}</span>
                  <span class="tag">${escapeHtml(ticket.agentLabel)}</span>
                </div>
                ${ticket.pattern ? `<p><strong>Pattern:</strong> ${escapeHtml(ticket.pattern)}</p>` : ""}
                ${ticket.meaning ? `<p><strong>Meaning:</strong> ${escapeHtml(ticket.meaning)}</p>` : ""}
                ${ticket.action ? `<p><strong>Action:</strong> ${escapeHtml(ticket.action)}</p>` : ""}
                ${ticket.comments ? `<p><strong>Comments:</strong> ${escapeHtml(ticket.comments)}</p>` : ""}
                ${ticket.csatRemarks.length ? `<p><strong>CSAT remarks:</strong> ${escapeHtml(ticket.csatRemarks.join(" | "))}</p>` : ""}
                ${ticket.cxReasons ? `<p><strong>CX reasons:</strong> ${escapeHtml(ticket.cxReasons)}</p>` : ""}
                ${ticket.cxExplanation ? `<p><strong>CX explanation:</strong> ${escapeHtml(ticket.cxExplanation)}</p>` : ""}
              </article>
            `
          )
          .join("")
      : '<p class="muted">No complete records remain in this RCA category after the current filters.</p>';
  }

  function renderDashboard() {
    if (!state.dataset) {
      return;
    }
    const tickets = filteredTickets();
    renderMeta(state.dataset);
    renderKpis(tickets);
    renderTrendChart(tickets);
    renderDistributionChart(tickets);
    renderRcaTable(tickets);
    renderPatternGrid(tickets);
    renderTicketTable(tickets);
    renderDetailPanel();
  }

  function applyDataset(dataset, sourceLabel) {
    state.dataset = dataset;
    state.filters.startDate = dataset.summary.dateRange.min;
    state.filters.endDate = dataset.summary.dateRange.max;
    state.filters.issue = "all";
    state.filters.search = "";
    state.filters.annotatedOnly = false;
    state.detailCategory = null;

    populateIssueFilter(dataset);
    syncControls();
    renderDashboard();

    els.emptyState.hidden = true;
    els.dashboardShell.hidden = false;
    els.exportJson.disabled = false;
    showStatus(
      `Processed ${dataset.summary.counts.completeTickets} complete records locally in your browser from ${sourceLabel}.`,
      []
    );
  }

  function clearSession() {
    state.dataset = null;
    state.detailCategory = null;
    els.importJson.value = "";
    els.qaFile.value = "";
    els.csatFile.value = "";
    els.cxFile.value = "";
    els.referenceFile.value = "";
    els.dashboardShell.hidden = true;
    els.emptyState.hidden = false;
    els.exportJson.disabled = true;
    showStatus("Session cleared. No data is stored on the host or persisted remotely.", []);
  }

  async function handleProcess() {
    els.processUploads.disabled = true;
    showStatus("Processing files locally in your browser. Nothing is uploaded to any server.", []);
    try {
      const importedJson = await processJsonImport();
      if (importedJson) {
        applyDataset(importedJson, "sanitized JSON import");
      } else {
        const dataset = await processCsvUploads();
        applyDataset(dataset, "uploaded CSV files");
      }
    } catch (error) {
      showStatus("The files could not be processed.", [error.message]);
    } finally {
      els.processUploads.disabled = false;
    }
  }

  function bindEvents() {
    els.processUploads.addEventListener("click", handleProcess);
    els.clearSession.addEventListener("click", clearSession);
    els.exportJson.addEventListener("click", () => {
      if (!state.dataset) {
        return;
      }
      const blob = new Blob([JSON.stringify(state.dataset, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "support-dashboard-session.json";
      anchor.click();
      URL.revokeObjectURL(url);
    });

    els.startDate.addEventListener("change", (event) => {
      state.filters.startDate = event.target.value;
      renderDashboard();
    });
    els.endDate.addEventListener("change", (event) => {
      state.filters.endDate = event.target.value;
      renderDashboard();
    });
    els.issueFilter.addEventListener("change", (event) => {
      state.filters.issue = event.target.value;
      renderDashboard();
    });
    els.searchInput.addEventListener("input", (event) => {
      state.filters.search = event.target.value;
      renderDashboard();
    });
    els.annotatedOnlyToggle.addEventListener("click", () => {
      state.filters.annotatedOnly = !state.filters.annotatedOnly;
      syncControls();
      renderDashboard();
    });
    els.resetFilters.addEventListener("click", () => {
      if (!state.dataset) {
        return;
      }
      state.filters.startDate = state.dataset.summary.dateRange.min;
      state.filters.endDate = state.dataset.summary.dateRange.max;
      state.filters.issue = "all";
      state.filters.search = "";
      state.filters.annotatedOnly = false;
      syncControls();
      renderDashboard();
    });
    els.rcaTable.addEventListener("click", (event) => {
      const button = event.target.closest("[data-category]");
      if (!button) {
        return;
      }
      state.detailCategory = button.getAttribute("data-category");
      renderDetailPanel();
      els.detailPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    els.ticketTableBody.addEventListener("click", (event) => {
      const button = event.target.closest("[data-category]");
      if (!button) {
        return;
      }
      state.detailCategory = button.getAttribute("data-category");
      renderDetailPanel();
      els.detailPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    els.closeDetail.addEventListener("click", () => {
      state.detailCategory = null;
      renderDetailPanel();
    });
  }

  bindEvents();
  clearSession();
})();
