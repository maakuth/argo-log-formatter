/**
 * Argo Log Formatter - Content Script
 */

let isPrettyMode = true;
let knownFields = new Set();
let selectedFields = new Set(['@timestamp', 'log.level', 'message', 'level', 'msg', 'timestamp', 'time']);
let selectedLevels = new Set(['info', 'warn', 'error', 'debug', 'fatal', 'trace', 'default']);
const STANDARD_LEVELS = ['info', 'warn', 'error', 'debug', 'fatal', 'trace', 'default'];

// Load preferences
chrome.storage.local.get(['isPrettyMode', 'selectedFields', 'selectedLevels'], (result) => {
    if (result.isPrettyMode !== undefined) {
        isPrettyMode = result.isPrettyMode;
    }
    if (result.selectedFields !== undefined) {
        selectedFields = new Set(result.selectedFields);
    }
    if (result.selectedLevels !== undefined) {
        selectedLevels = new Set(result.selectedLevels);
    }
});

function savePreferences() {
    chrome.storage.local.set({
        isPrettyMode: isPrettyMode,
        selectedFields: Array.from(selectedFields),
        selectedLevels: Array.from(selectedLevels)
    });
}

function initControls(viewerContainer) {
    if (document.getElementById('argo-log-formatter-controls')) return;

    const controls = document.createElement('div');
    controls.id = 'argo-log-formatter-controls';

    const topRow = document.createElement('div');
    topRow.id = 'alf-top-row';

    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'alf-toggle-btn';
    toggleBtn.innerText = isPrettyMode ? 'Raw JSON' : 'Pretty JSON';
    toggleBtn.onclick = () => {
        isPrettyMode = !isPrettyMode;
        toggleBtn.innerText = isPrettyMode ? 'Raw JSON' : 'Pretty JSON';
        savePreferences();
        updateAllLogsVisibility();
    };

    const label = document.createElement('span');
    label.innerText = "Fields: ";

    const fieldsContainer = document.createElement('div');
    fieldsContainer.id = 'alf-fields-container';
    
    const levelsLabel = document.createElement('span');
    levelsLabel.innerText = "Levels: ";
    levelsLabel.style.marginLeft = "15px";

    const levelsContainer = document.createElement('div');
    levelsContainer.id = 'alf-levels-container';
    levelsContainer.style.display = 'flex';
    levelsContainer.style.flexWrap = 'wrap';
    levelsContainer.style.gap = '10px';
    levelsContainer.style.alignItems = 'center';

    topRow.appendChild(toggleBtn);
    topRow.appendChild(levelsLabel);
    topRow.appendChild(levelsContainer);
    topRow.appendChild(label);
    topRow.appendChild(fieldsContainer);
    controls.appendChild(topRow);

    viewerContainer.insertBefore(controls, viewerContainer.firstChild);
    
    renderFieldCheckboxes();
    renderLevelCheckboxes();
}

function updateFieldCheckboxes() {
    renderFieldCheckboxes();
}

function renderFieldCheckboxes() {
    const container = document.getElementById('alf-fields-container');
    if (!container) return;

    // Clear existing
    container.innerHTML = '';

    // Sort fields: prioritize timestamp, level, message, then alphabetical
    const sortedFields = Array.from(knownFields).sort((a, b) => {
        const priority = ['@timestamp', 'timestamp', 'time', 'log.level', 'level', 'message', 'msg'];
        const aIdx = priority.indexOf(a);
        const bIdx = priority.indexOf(b);
        if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
        if (aIdx !== -1) return -1;
        if (bIdx !== -1) return 1;
        return a.localeCompare(b);
    });

    sortedFields.forEach(field => {
        const label = document.createElement('label');
        label.className = 'alf-field-checkbox';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedFields.has(field);
        cb.onchange = (e) => {
            if (e.target.checked) {
                selectedFields.add(field);
            } else {
                selectedFields.delete(field);
            }
            savePreferences();
            reprocessAllLogs();
        };

        label.appendChild(cb);
        label.appendChild(document.createTextNode(field));
        container.appendChild(label);
    });
}

function renderLevelCheckboxes() {
    const container = document.getElementById('alf-levels-container');
    if (!container) return;
    container.innerHTML = '';
    
    STANDARD_LEVELS.forEach(level => {
        const label = document.createElement('label');
        label.className = 'alf-field-checkbox';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedLevels.has(level);
        cb.onchange = (e) => {
            if (e.target.checked) selectedLevels.add(level);
            else selectedLevels.delete(level);
            savePreferences();
            applyLevelFilters();
        };

        label.appendChild(cb);
        label.appendChild(document.createTextNode(level.toUpperCase()));
        container.appendChild(label);
    });
}

function applyLevelFilters() {
    document.querySelectorAll('.noscroll').forEach(row => {
        const lvl = row.dataset.alfLevel;
        if (lvl) {
            if (selectedLevels.has(lvl)) {
                row.classList.remove('alf-hidden-level');
            } else {
                row.classList.add('alf-hidden-level');
            }
        }
    });
}

function normalizeLevel(level) {
    if (!level) return 'default';
    const l = level.toLowerCase();
    if (l.includes('info')) return 'info';
    if (l.includes('warn')) return 'warn';
    if (l.includes('err')) return 'error';
    if (l.includes('fail') || l.includes('fatal')) return 'fatal';
    if (l.includes('debug')) return 'debug';
    if (l.includes('trace')) return 'trace';
    return 'default';
}

function getLevelClass(level) {
    if (!level) return 'alf-level-default';
    const l = level.toLowerCase();
    if (l.includes('info')) return 'alf-level-info';
    if (l.includes('warn')) return 'alf-level-warn';
    if (l.includes('err')) return 'alf-level-error';
    if (l.includes('fail') || l.includes('fatal')) return 'alf-level-fatal';
    if (l.includes('debug') || l.includes('trace')) return 'alf-level-debug';
    return 'alf-level-default';
}

function createFormattedLog(parsedObj) {
    const container = document.createElement('div');
    container.className = 'alf-formatted-log';

    const mainLine = document.createElement('div');
    mainLine.className = 'alf-main-line';

    const metadata = {};
    let hasMetadata = false;

    // We iterate through selected fields first to maintain order
    const fieldsToRender = Array.from(selectedFields).filter(f => parsedObj[f] !== undefined);

    fieldsToRender.forEach(field => {
        const val = parsedObj[field];
        const span = document.createElement('span');

        if (field === '@timestamp' || field === 'timestamp' || field === 'time') {
            span.className = 'alf-field-timestamp';
            span.innerText = val;
        } else if (field === 'log.level' || field === 'level') {
            span.className = `alf-field-level ${getLevelClass(val)}`;
            span.innerText = val;
        } else if (field === 'message' || field === 'msg') {
            span.className = 'alf-field-message';
            span.innerText = val;
        } else {
            span.className = 'alf-field-generic';
            span.innerHTML = `<span class="alf-field-generic-key">${field}:</span> ${typeof val === 'object' ? JSON.stringify(val) : val}`;
        }
        mainLine.appendChild(span);
    });

    // Collect unselected fields for metadata dropdown
    Object.keys(parsedObj).forEach(key => {
        if (!selectedFields.has(key)) {
            metadata[key] = parsedObj[key];
            hasMetadata = true;
        }
    });

    container.appendChild(mainLine);

    if (hasMetadata) {
        const details = document.createElement('details');
        details.className = 'alf-metadata-details';
        
        const summary = document.createElement('summary');
        summary.className = 'alf-metadata-summary';
        summary.innerText = '{...}';
        
        const pre = document.createElement('pre');
        pre.className = 'alf-metadata-content';
        pre.innerText = JSON.stringify(metadata, null, 2);

        details.appendChild(summary);
        details.appendChild(pre);
        mainLine.appendChild(details);
    }

    return container;
}

function processLogLine(rowDiv) {
    // Check if already processed
    if (rowDiv.dataset.alfProcessed) return;
    rowDiv.dataset.alfProcessed = "true";

    const codeSpan = rowDiv.querySelector('code span');
    if (!codeSpan) return;

    const rawText = codeSpan.innerText;
    let normalizedLevel = 'default';
    
    if (rawText.trim().startsWith('{')) {
        try {
            const parsed = JSON.parse(rawText);
            
            // It's valid JSON. Keep track of fields
            let newFieldsFound = false;
            Object.keys(parsed).forEach(k => {
                if (!knownFields.has(k)) {
                    knownFields.add(k);
                    newFieldsFound = true;
                }
            });

            if (newFieldsFound) {
                updateFieldCheckboxes();
            }

            let rawLevel = parsed['log.level'] || parsed['level'];
            normalizedLevel = normalizeLevel(rawLevel);

            // Build formatted div
            const formattedDiv = createFormattedLog(parsed);
            
            // Add classes for toggling
            codeSpan.classList.add('alf-raw-span');
            
            rowDiv.appendChild(formattedDiv);

            if (isPrettyMode) {
                codeSpan.classList.add('alf-hidden');
            } else {
                formattedDiv.classList.add('alf-hidden');
            }

        } catch (e) {
            // Not valid JSON, leave it as is
        }
    }
    
    // Apply level filter to the row
    rowDiv.dataset.alfLevel = normalizedLevel;
    if (!selectedLevels.has(normalizedLevel)) {
        rowDiv.classList.add('alf-hidden-level');
    }
}

function updateAllLogsVisibility() {
    const rawSpans = document.querySelectorAll('.alf-raw-span');
    const formattedDivs = document.querySelectorAll('.alf-formatted-log');

    if (isPrettyMode) {
        rawSpans.forEach(s => s.classList.add('alf-hidden'));
        formattedDivs.forEach(d => d.classList.remove('alf-hidden'));
    } else {
        rawSpans.forEach(s => s.classList.remove('alf-hidden'));
        formattedDivs.forEach(d => d.classList.add('alf-hidden'));
    }
}

function reprocessAllLogs() {
    // Remove existing formatted logs
    document.querySelectorAll('.alf-formatted-log').forEach(e => e.remove());
    
    // Reprocess every row
    document.querySelectorAll('.noscroll').forEach(row => {
        row.dataset.alfProcessed = ""; // reset
        processLogLine(row);
    });
}

// ----------------------------------------------------
// Mutation Observer to watch for DOM changes
// ----------------------------------------------------

const observer = new MutationObserver((mutations) => {
    let viewerContainer = document.querySelector('.pod-logs-viewer');
    
    if (viewerContainer) {
        initControls(viewerContainer);
    }

    mutations.forEach((mutation) => {
        if (mutation.addedNodes) {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === 1) { // ELEMENT_NODE
                    if (node.classList && node.classList.contains('noscroll')) {
                        processLogLine(node);
                    } else if (node.querySelector) {
                        const logs = node.querySelectorAll('.noscroll');
                        logs.forEach(processLogLine);
                    }
                }
            });
        }
    });
});

// Start observing the body for the pod logs viewer to appear
observer.observe(document.body, {
    childList: true,
    subtree: true
});

// Process existing logs if they are already on the page when script loads
document.querySelectorAll('.noscroll').forEach(processLogLine);
