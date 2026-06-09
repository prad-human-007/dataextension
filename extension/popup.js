let lastRows = [];

const extractButton = document.getElementById("extract");
const copyJsonButton = document.getElementById("copyJson");
const copyCsvButton = document.getElementById("copyCsv");
const output = document.getElementById("output");
const statusText = document.getElementById("status");
const countText = document.getElementById("count");

extractButton.addEventListener("click", async () => {
  setStatus("Extracting...");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      throw new Error("No active tab found.");
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractMapsFeedChildren
    });

    if (!result.ok) {
      throw new Error(result.error);
    }

    lastRows = result.children;
    output.value = JSON.stringify(lastRows, null, 2);
    countText.textContent = `${lastRows.length} children`;
    copyJsonButton.disabled = lastRows.length === 0;
    copyCsvButton.disabled = lastRows.length === 0;
    setStatus(`Extracted ${lastRows.length} direct feed children.`);
  } catch (error) {
    lastRows = [];
    output.value = "";
    countText.textContent = "0 children";
    copyJsonButton.disabled = true;
    copyCsvButton.disabled = true;
    setStatus(error.message || "Extraction failed.");
  }
});

copyJsonButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(JSON.stringify(lastRows, null, 2));
  setStatus("Copied JSON.");
});

copyCsvButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(toCsv(lastRows));
  setStatus("Copied CSV.");
});

function setStatus(message) {
  statusText.textContent = message;
}

function toCsv(rows) {
  const headers = ["index", "text", "links"];
  const lines = [headers.join(",")];

  for (const row of rows) {
    const links = row.links
      .map((link) => `${link.text || link.ariaLabel || ""} ${link.href}`.trim())
      .join(" | ");

    lines.push([
      csvCell(row.index),
      csvCell(row.text),
      csvCell(links)
    ].join(","));
  }

  return lines.join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

function extractMapsFeedChildren() {
  const feed = document.querySelector('div[role="feed"][aria-label^="Results for"]');

  if (!feed) {
    return {
      ok: false,
      error: 'Could not find div[role="feed"][aria-label^="Results for"].'
    };
  }

  const children = Array.from(feed.children).map((child, index) => {
    const links = Array.from(child.querySelectorAll("a[href]")).map((anchor) => ({
      text: normalizeText(anchor.innerText || anchor.textContent),
      ariaLabel: anchor.getAttribute("aria-label") || "",
      href: anchor.href
    }));

    return {
      index,
      tagName: child.tagName.toLowerCase(),
      className: child.className || "",
      text: normalizeText(child.innerText || child.textContent),
      links
    };
  });

  return {
    ok: true,
    feedAriaLabel: feed.getAttribute("aria-label") || "",
    childCount: children.length,
    children
  };

  function normalizeText(value) {
    return String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
}
