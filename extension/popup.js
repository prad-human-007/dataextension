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
  const headers = ["index", "text", "links", "detailText", "detailPhones", "detailAddresses", "detailLinks"];
  const lines = [headers.join(",")];

  for (const row of rows) {
    const links = row.links
      .map((link) => `${link.text || link.ariaLabel || ""} ${link.href}`.trim())
      .join(" | ");
    const detailLinks = (row.detail?.links || [])
      .map((link) => `${link.text || link.ariaLabel || ""} ${link.href}`.trim())
      .join(" | ");

    lines.push([
      csvCell(row.index),
      csvCell(row.text),
      csvCell(links),
      csvCell(row.detail?.text || ""),
      csvCell((row.detail?.phoneNumbers || []).join(" | ")),
      csvCell((row.detail?.addresses || []).join(" | ")),
      csvCell(detailLinks)
    ].join(","));
  }

  return lines.join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

async function extractMapsFeedChildren() {
  const feed = document.querySelector('div[role="feed"][aria-label^="Results for"]');

  if (!feed) {
    return {
      ok: false,
      error: 'Could not find div[role="feed"][aria-label^="Results for"].'
    };
  }

  const children = [];
  const feedChildren = Array.from(feed.children);

  for (let index = 0; index < feedChildren.length; index += 1) {
    const child = feedChildren[index];
    const links = Array.from(child.querySelectorAll("a[href]")).map((anchor) => ({
      text: normalizeText(anchor.innerText || anchor.textContent),
      ariaLabel: anchor.getAttribute("aria-label") || "",
      href: anchor.href
    }));

    const beforePanelText = getDetailPanelText(feed);
    await clickFeedChild(child, beforePanelText);
    await waitForDetailPanelChange(feed, beforePanelText);

    children.push({
      index,
      tagName: child.tagName.toLowerCase(),
      className: child.className || "",
      text: normalizeText(child.innerText || child.textContent),
      links,
      detail: getDetailSnapshot(feed)
    });
  }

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

  async function clickFeedChild(element, previousPanelText) {
    element.scrollIntoView({ block: "center", inline: "nearest" });
    await sleep(250);

    const rect = element.getBoundingClientRect();
    const x = Math.round(rect.left + Math.min(Math.max(rect.width * 0.22, 48), 180));
    const y = Math.round(rect.top + Math.min(Math.max(rect.height * 0.35, 42), rect.height - 12));
    const target = document.elementFromPoint(x, y) || element;

    dispatchPointerClick(target, x, y);
    await sleep(150);

    const currentPanelText = getDetailPanelText(feed);
    if (!currentPanelText || currentPanelText === previousPanelText) {
      const cardTarget = getClickableCardTarget(element);
      cardTarget.click();
      await sleep(150);
    }
  }

  function dispatchPointerClick(target, x, y) {
    const eventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: window.screenX + x,
      screenY: window.screenY + y,
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true
    };

    target.dispatchEvent(new PointerEvent("pointerover", eventInit));
    target.dispatchEvent(new PointerEvent("pointerenter", eventInit));
    target.dispatchEvent(new MouseEvent("mouseover", eventInit));
    target.dispatchEvent(new MouseEvent("mouseenter", eventInit));
    target.dispatchEvent(new PointerEvent("pointerdown", eventInit));
    target.dispatchEvent(new MouseEvent("mousedown", eventInit));
    target.dispatchEvent(new PointerEvent("pointerup", { ...eventInit, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("mouseup", { ...eventInit, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("click", { ...eventInit, buttons: 0 }));
  }

  function getClickableCardTarget(element) {
    const ignoredLabels = /website|directions|share|save|nearby|send to phone/i;
    const candidates = Array.from(element.querySelectorAll('[role="button"], a, button, [tabindex]'))
      .filter(isVisible)
      .filter((candidate) => !ignoredLabels.test(candidate.getAttribute("aria-label") || candidate.innerText || ""));

    return candidates[0] || element;
  }

  async function waitForDetailPanelChange(feedElement, previousText) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < 2500) {
      await sleep(150);

      const currentText = getDetailPanelText(feedElement);
      if (currentText && currentText !== previousText) {
        return;
      }
    }
  }

  function getDetailSnapshot(feedElement) {
    const root = getDetailPanelRoot(feedElement);

    if (!root) {
      return {
        text: "",
        links: [],
        phoneNumbers: [],
        addresses: []
      };
    }

    const text = normalizeText(root.innerText || root.textContent);
    const links = Array.from(root.querySelectorAll("a[href]")).map((anchor) => ({
      text: normalizeText(anchor.innerText || anchor.textContent),
      ariaLabel: anchor.getAttribute("aria-label") || "",
      href: anchor.href
    }));

    return {
      text,
      links,
      phoneNumbers: extractPhoneNumbers(text),
      addresses: extractAddressLines(text)
    };
  }

  function getDetailPanelText(feedElement) {
    const root = getDetailPanelRoot(feedElement);
    return root ? normalizeText(root.innerText || root.textContent) : "";
  }

  function getDetailPanelRoot(feedElement) {
    const roots = Array.from(document.querySelectorAll('[role="main"], [role="dialog"], div[aria-label]'))
      .filter((element) => element !== feedElement && !feedElement.contains(element) && !element.contains(feedElement))
      .filter(isVisible)
      .map((element) => ({
        element,
        textLength: normalizeText(element.innerText || element.textContent).length,
        rect: element.getBoundingClientRect()
      }))
      .filter((item) => item.textLength > 0 && item.rect.width > 250 && item.rect.height > 200)
      .sort((a, b) => b.textLength - a.textLength);

    return roots[0]?.element || null;
  }

  function isVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);

    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none"
    );
  }

  function extractPhoneNumbers(text) {
    return Array.from(new Set(text.match(/(?:\+91[\s-]?)?(?:0\d{2,4}[\s-]?)?\d{5}[\s-]?\d{5}|\b\d{8,12}\b/g) || []));
  }

  function extractAddressLines(text) {
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /\b(?:road|rd|street|st|lane|compound|estate|mumbai|maharashtra|india|\d{6})\b/i.test(line));
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
