// "Ardia Switch" for Alfred: a single script behind every command of the workflow.
//
//   Script Filters: osascript -l JavaScript dzgnd-ardia.js <tabs|pins|bms|spaces> [query]
//   Shared action:  osascript -l JavaScript dzgnd-ardia.js run '<action JSON>'
//   Diagnostics:    osascript -l JavaScript dzgnd-ardia.js doctor
//
// Data sources:
//   - Tabs, pinned tabs and profiles: Ardia's AppleScript dictionary.
//   - Bookmarks: Ardia's `bookmarks-cache.json`, with Chromium's Bookmarks files as fallback.
//   - Window labels/order hints: Ardia plus macOS accessibility data (when permitted).
//
// Script Filters filter their own results: "Alfred filters results" must be unchecked.

ObjC.import('Foundation');
ObjC.import('AppKit');

const VERSION = '1.4.2';
const BROWSER = 'Ardia';
const BUNDLE_ID = 'com.ardia.browser';
const DATA_DIR = `${$.NSHomeDirectory().js}/Library/Application Support/${BUNDLE_ID}`;
const USER_DATA = `${DATA_DIR}/Chromium`;
const CACHE_SECONDS = 10;
const CACHE_SCHEMA = 2;
const CACHE_FILES = ['tabs', 'pins', 'window-labels'];
const FILTERS = new Set(['tabs', 'pins', 'bms', 'spaces']);

// Ardia's scripting bridge throws on some missing values: returns fn() or `fallback`.
const attempt = (fn, fallback = null) => {
	try {
		return fn();
	} catch (e) {
		return typeof fallback === 'function' ? fallback(e) : fallback;
	}
};

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const asString = (value) => (value == null ? '' : String(value));
const flatMap = (values, map) => {
	const result = [];
	values.forEach((value, index) =>
		map(value, index).forEach((mapped) => result.push(mapped)),
	);
	return result;
};
const entries = (object) =>
	Object.keys(object || {}).map((key) => [key, object[key]]);
const toObject = (pairs) =>
	pairs.reduce((result, [key, value]) => {
		result[key] = value;
		return result;
	}, {});

function run([command = '', input = '']) {
	let actionType = '';
	try {
		if (command === 'run') {
			const action = JSON.parse(input);
			actionType = action && action.type;
			if (!action || !has(Actions, action.type)) {
				throw new Error(`Unknown action: "${action && action.type}"`);
			}
			Actions[action.type](action);
			return '';
		}
		if (command === 'doctor') {
			return Commands.doctor();
		}
		if (command === 'flush') {
			return Cache.flush();
		}
		if (FILTERS.has(command)) {
			return Alfred.output(Commands[command](input));
		}
		throw new Error(`Unknown command: "${command}"`);
	} catch (e) {
		ArdiaApp.trace(`error: ${e}`);
		if (actionType === 'privateCopy' || actionType === 'privateMove') {
			Alfred.notify('Ardia Switch', 'The Incognito action failed. Check Ardia and Alfred’s debugger.');
			return '';
		}
		return Alfred.output([Alfred.message('Ardia workflow error', asString(e))]);
	}
}

// ---------------------------------------------------------------------------
// Script Filter commands
// ---------------------------------------------------------------------------

// Runs `list` only when Ardia is open: scripting a closed app would launch it
const whenRunning = (list) =>
	ArdiaApp.isRunning() ? list() : [Alfred.notRunning()];

const Commands = {
	// Every open tab across all windows.
	// The list is reloaded when the keyword opens (empty query) and reused while typing.
	tabs: (query) =>
		whenRunning(() =>
			Alfred.filter(
				Commands.tabEntries(Cache.get('tabs', query, ArdiaApp.openTabs)),
				query,
				'No Ardia tab found',
			),
		),

	// Pinned tabs, grouped by window/profile and displayed in sidebar order
	pins: (query) =>
		whenRunning(() => {
			const pinned = Cache.get('pins', query, ArdiaApp.pinnedTabs);
			const entries = Commands.tabEntries(
				pinned,
				({
					order,
					title,
					url,
					tabId,
					profileId,
					space,
					windowId,
					windowLabel,
					sleeping,
					hidden,
				}) => ({
					type: 'pin',
					order,
					title,
					url,
					tabId,
					profileId,
					space,
					windowId,
					windowLabel,
					sleeping,
					hidden,
				}),
			);
			return Alfred.filter(entries, query, 'No pinned Ardia tab found');
		}),

	// Every bookmark, with its folder path
	bms(query) {
		const entries = ArdiaFiles.bookmarks().map(({ title, url, path }) => ({
			item: Alfred.urlItem({
				title,
				subtitle: path.length ? `${path.join(' › ')} · ${url}` : url,
				url,
				action: { type: 'url', url },
			}),
			search: Text.searchable(title, url, ...path),
		}));
		return Alfred.filter(entries, query, 'No Ardia bookmark found');
	},

	// Ardia profiles (the command remains named `spaces` for workflow compatibility).
	// Incognito windows have no profile, so they never contribute rows.
	spaces: (query) =>
		whenRunning(() => {
			const windows = ArdiaApp.windows().filter(
				(win) => !attempt(() => win.incognito(), false),
			);
			if (!windows.length) {
				return [Alfred.message('No Ardia window with a profile is open')];
			}
			const labels = ArdiaApp.windowLabels();
			const active = windows.map((win) => ArdiaApp.activeProfileId(win));
			const entries = flatMap(windows, (win, index) => {
				const windowId = asString(win.id());
				const windowLabel = labels.get(windowId) || 'A';
				return ArdiaApp.profiles().map(({ id, name }) => ({
					item: {
						title: name,
						subtitle:
							id === active[index]
								? `Current profile in [${windowLabel}] window`
								: `Switch to this profile in [${windowLabel}] window`,
						arg: JSON.stringify({
							type: 'space',
							windowId,
							windowLabel,
							profileId: id,
							name,
						}),
					},
					search: Text.searchable(windowLabel, name),
				}));
			});
			return Alfred.filter(entries, query, 'No Ardia profile found');
		}),

	// Alfred rows shared by tabs and pins; `actionFor(tab, spaces)` builds the Enter action.
	// Group only within a window so a tab action never resolves in another window.
	tabEntries(
		tabs,
		actionFor = (tab, spaces) => ({
			type: 'tab',
			tabId: tab.tabId,
			url: tab.url,
			space: spaces[0],
			windowId: tab.windowId,
			windowLabel: tab.windowLabel,
			profileId: tab.profileId,
			sleeping: tab.sleeping,
			hidden: tab.hidden,
		}),
	) {
		const groups = new Map();
		tabs.forEach((tab) => {
			const key = `${tab.windowId || ''}\0${tab.tabId || tab.url}`;
			if (!groups.has(key)) {
				groups.set(key, {
					tab,
					locations: new Set(),
					spaces: new Set(),
					titles: new Set(),
				});
			}
			const group = groups.get(key);
			const label = tab.windowLabel || tab.windowId;
			group.locations.add(label ? `[${label}] ${tab.space}` : tab.space);
			group.spaces.add(tab.space);
			group.titles.add(tab.title);
		});

		return [...groups.values()].map(({ tab, locations, spaces, titles }) => {
			const names = [...spaces];
			const places = [...locations];
			const windowLabel = `[${tab.windowLabel || tab.windowId}]`;
			const where =
				places.length > 3
					? `${windowLabel} ★ ${places.length} profiles`
					: places.join(', ');
			const title = tab.title || Text.bareUrl(tab.url);
			return {
				item: Alfred.urlItem({
					uid: [tab.windowId, tab.tabId].filter(Boolean).join(':'),
					title: `${tab.sleeping ? '○ ' : ''}${title}`,
					subtitle: where ? `${where} · ${tab.url}` : tab.url,
					url: tab.url,
					action: actionFor(tab, names),
				}),
				search: Text.searchable(...titles, tab.url, ...places),
			};
		});
	},

	// Plain-text summary of what the workflow sees, to run in the Terminal
	doctor() {
		const running = ArdiaApp.isRunning();
		const lines = [
			`dzgnd-ardia.js ${VERSION}`,
			`Ardia running: ${running ? 'yes' : 'no'}`,
		];

		if (running) {
			const labels = ArdiaApp.windowLabels();
			ArdiaApp.windows().forEach((win, w) => {
				const windowId = asString(win.id());
				const name = attempt(() => win.name(), '?');
				const state = attempt(() => win.incognito(), false)
					? 'incognito (no profile)'
					: `current profile "${ArdiaApp.activeProfileName(win)}"`;
				lines.push(
					`Window ${w + 1} [${labels.get(windowId) || '?'}]: ${state} | "${name}"`,
				);
				lines.push(
					`  Tabs: ${attempt(
						() => win.tabs.id().length,
						(e) => `unreadable (${e})`,
					)}`,
				);
			});
			const screen = ArdiaApp.screenOrder();
			const pinned = ArdiaApp.pinnedTabs();
			const tiles = ArdiaApp.openTabs().filter((tab) => tab.pinAs === 'tile');
			lines.push(
				`Distinct tabs: ${ArdiaApp.openTabs().length}`,
				`Profiles: ${ArdiaApp.profiles().length}`,
				`On-screen order (macOS): ${screen ? screen.map((name, i) => `${i + 1}. "${name}"`).join('  ') : 'unreadable without Accessibility access → using Ardia order'}`,
				`Pinned tabs (sidebar): ${pinned.length}`,
				...pinned.map(
					({ order, title, url }) => `  ${order + 1}. ${title} | ${url}`,
				),
				`Top-app tiles: ${tiles.length}`,
			);
		}

		const bookmarks = ArdiaFiles.bookmarks();
		lines.push(`Bookmarks: ${bookmarks.length} → bms`);

		return lines.join('\n');
	},
};

// ---------------------------------------------------------------------------
// Shared action: every Alfred row passes a { type, … } object
// ---------------------------------------------------------------------------

const Actions = {
	launch: () => ArdiaApp.app().activate(),

	// The row carries the complete target, avoiding another state scan on Enter.
	tab: ({ tabId, url, windowId, profileId, sleeping, hidden }) => {
		if (!ArdiaApp.isRunning()) {
			throw new Error('Ardia is not running');
		}
		if (!tabId || !windowId) {
			throw new Error('Invalid tab action');
		}
		ArdiaApp.focus({
			win: ArdiaApp.app().windows.byId(windowId),
			tabId,
			profileId,
			sleeping,
			hidden,
			url,
		});
	},

	// Pinned tab: focus its exact Ardia tab, or open the URL if it closed meanwhile.
	pin: ({ tabId, url, windowId, profileId, sleeping, hidden }) => {
		if (!ArdiaApp.isRunning()) {
			throw new Error('Ardia is not running');
		}
		ArdiaApp.focus({
			win: ArdiaApp.app().windows.byId(windowId),
			tabId,
			url,
			profileId,
			sleeping,
			hidden,
		});
	},

	url: ({ url }) => ArdiaApp.openUrl(url),

	privateCopy: () => ArdiaApp.openInIncognito(false),

	privateMove: () => ArdiaApp.openInIncognito(true),

	space: ({ windowId, profileId, name }) =>
		ArdiaApp.focusProfile(profileId, name, windowId),
};

// ---------------------------------------------------------------------------
// Ardia: AppleScript dictionary
// ---------------------------------------------------------------------------

let orderedWindows = null; // Memoized for the run: one System Events round trip
let ardiaApplication = null;
let ardiaProfiles = null;
let windowLabels = null;
let cacheDirectory = null;
let sessionData = null;
let sessionTabData = null;

const ArdiaApp = {
	app: () => ardiaApplication || (ardiaApplication = Application(BROWSER)),

	isRunning: () => ArdiaApp.app().running(),

	// Shown in Alfred's debugger (stderr), without touching the JSON on stdout
	trace: (message) => console.log(`[ardia ${VERSION}] ${message}`),

	systemWindows: () =>
		Application('System Events').processes.byName(BROWSER).windows,

	// Ardia's dictionary already returns windows in front-to-back order.
	windows() {
		if (!orderedWindows) {
			orderedWindows = ArdiaApp.app().windows();
		}
		return orderedWindows;
	},

	// Window titles in on-screen order, or null without the Accessibility permission
	screenOrder: () =>
		attempt(
			() => ArdiaApp.systemWindows().name(),
			(e) =>
				ArdiaApp.trace(
					`on-screen order unreadable; using Ardia order (${e})`,
				) || null,
		),

	// Map Ardia window ids to useful labels made from each display's macOS name.
	// When several windows share a display, append their on-screen zone.
	windowLabels() {
		if (windowLabels) {
			return windowLabels;
		}

		const wins = ArdiaApp.app().windows;
		const allIds = wins.id().map(String);
		// Incognito windows have no profile and must not consume a zone number.
		const incognitoFlags = attempt(() => wins.incognito(), []);
		const ids = allIds.filter((id, index) => !incognitoFlags[index]);
		const storedData = ArdiaFiles.readJSON(Cache.path('window-labels'));
		const stored = (storedData && storedData.labels) || {};
		const storedIds = (storedData && storedData.windowIds) || Object.keys(stored);
		const sameWindows =
			ids.length === storedIds.length &&
			ids.every((id) => storedIds.includes(id));
		if (ids.length && sameWindows && ids.every((id) => stored[id])) {
			windowLabels = new Map(ids.map((id) => [id, stored[id]]));
			return windowLabels;
		}
		const names = attempt(() => wins.name(), []);
		const geometry = attempt(() => {
			const windows = ArdiaApp.systemWindows();
			return {
				names: windows.name(),
				positions: windows.position(),
				sizes: windows.size(),
			};
		}, null);
		const screens = $.NSScreen.screens;
		const screenRects = [];
		const mainScreen = $.NSScreen.mainScreen;
		const mainFrame = mainScreen.frame;
		const axOriginY = Number(mainFrame.origin.y + mainFrame.size.height);
		for (let i = 0; i < screens.count; i++) {
			const screen = screens.objectAtIndex(i);
			const frame = screen.frame;
			const rect = {
				x: Number(frame.origin.x),
				y: Number(frame.origin.y),
				width: Number(frame.size.width),
				height: Number(frame.size.height),
				name: screen.localizedName.js,
				main: screen.isEqual($.NSScreen.mainScreen),
			};
			screenRects.push(rect);
		}
		screenRects.forEach((screen) => {
			// Accessibility coordinates use the main screen's top-left as (0, 0),
			// whereas AppKit uses the global bottom-left.
			screen.y = axOriginY - screen.y - screen.height;
		});

		const rectangles = geometry
			? geometry.positions.map((position, i) => {
					const size = geometry.sizes[i];
					return position && size
						? {
								x: Number(position[0]),
								y: Number(position[1]),
								width: Number(size[0]),
								height: Number(size[1]),
							}
						: null;
				})
			: [];

		const descriptors = ids.map((id) => {
			const i = allIds.indexOf(id);
			const rect =
				rectangles[i] ||
				(geometry &&
					geometry.names.findIndex(
						(name) => asString(name) === asString(names[i]),
					) >= 0
					? rectangles[
							geometry.names.findIndex(
								(name) => asString(name) === asString(names[i]),
							)
						]
					: null);
			const screen = rect
				? screenRects
						.map((candidate) => {
							const x1 = Math.max(rect.x, candidate.x);
							const y1 = Math.max(rect.y, candidate.y);
							const x2 = Math.min(
								rect.x + rect.width,
								candidate.x + candidate.width,
							);
							const y2 = Math.min(
								rect.y + rect.height,
								candidate.y + candidate.height,
							);
							return {
								screen: candidate,
								overlap: Math.max(0, x2 - x1) * Math.max(0, y2 - y1),
							};
						})
						.sort((a, b) => b.overlap - a.overlap)[0].screen
				: null;
			return { id, rect, screen, index: i };
		});

		windowLabels = new Map();
		const fallbackScreen = screenRects.find((candidate) => candidate.main) ||
			screenRects[0] || { name: 'Display', main: true, width: 0, height: 0 };
		const externalScreen =
			screenRects.find((candidate) => !candidate.main) || fallbackScreen;
		descriptors.forEach((descriptor, index) => {
			descriptor.screen =
				descriptor.screen || (index === 0 ? fallbackScreen : externalScreen);
		});
		screenRects.forEach((screen) => {
			const siblings = descriptors
				.filter((descriptor) => descriptor.screen === screen)
				.sort((a, b) => {
					if (a.rect && b.rect) {
						return (
							a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.index - b.index
						);
					}
					return a.index - b.index;
				});
			siblings.forEach((descriptor, siblingIndex) => {
				let label = ArdiaApp.displayName(screen);
				if (siblings.length > 1) {
					label += `.${`0${siblingIndex + 1}`.slice(-2)}`;
				}
				windowLabels.set(descriptor.id, label);
			});
		});
		descriptors.forEach(({ id }) => {
			if (!windowLabels.has(id)) {
				windowLabels.set(id, ArdiaApp.displayName(fallbackScreen));
			}
		});
		Cache.writeJSON(Cache.path('window-labels'), {
			savedAt: Date.now(),
			windowIds: ids,
			labels: toObject([...windowLabels]),
		});
		return windowLabels;
	},

	displayName(screen) {
		const normalized = Text.normalize(screen.name).replace(/[^a-z0-9]/g, '');
		const integrated =
			screen.main &&
			(/integr|ecranretin|built.?in/i.test(normalized) ||
				screen.height < screen.width / 1.5);
		if (integrated) {
			return screen.width >= 2000
				? 'MBP16'
				: screen.width >= 1800
					? 'MBP14'
					: 'MBP';
		}
		return normalized.toUpperCase() || (screen.main ? 'MBP' : 'DISPLAY');
	},

	// Activates Ardia and raises `win` above its other windows.
	bringForward(win) {
		ArdiaApp.app().activate();
		return attempt(
			() => {
				const ardiaWindows = ArdiaApp.app().windows;
				const targetId = asString(win.id());
				const index = ardiaWindows
					.id()
					.findIndex((id) => asString(id) === targetId);
				if (index < 0) {
					throw new Error('Ardia window not found');
				}
				ArdiaApp.systemWindows()[index].actions.byName('AXRaise').perform();
				return true;
			},
			(e) => ArdiaApp.trace(`could not bring window forward (${e})`) || false,
		);
	},

	activeProfileId: (win) => attempt(() => asString(win.activeProfile.id()), ''),

	activeProfileName: (win) => attempt(() => win.activeProfile.name() || '', ''),

	profiles() {
		if (!ardiaProfiles) {
			ardiaProfiles = ArdiaApp.app()
				.profiles()
				.map((profile) =>
					attempt(
						() => ({
							id: asString(profile.id()),
							name: profile.name() || '',
						}),
						null,
					),
				)
				.filter((profile) => profile && profile.id && profile.name);
		}
		return ardiaProfiles;
	},

	readTabFields: (collection, pinned = false) => [
		collection.id(),
		collection.title(),
		collection.url(),
		...(pinned ? [collection.ispinned()] : []),
	],

	// Pinned tabs of a collection, in sidebar order.
	readPinned(collection) {
		const [ids, titles, urls, flags] = ArdiaApp.readTabFields(collection, true);
		const pinned = [];
		for (let i = 0; i < ids.length; i++) {
			if (flags[i]) {
				const tab = {
					tabId: asString(ids[i]),
					title: titles[i] || '',
					url: urls[i] || '',
					order: pinned.length,
				};
				pinned.push(tab);
			}
		}
		return pinned;
	},

	// Session state retains every pinned copy, including inactive profiles/windows.
	pinnedTabs: () => ArdiaApp.openTabs().filter((tab) => tab.pinned),

	// session.json includes tabs hidden behind inactive profiles and sleeping tabs without
	// additional Apple Events, while Ardia's window tabs expose only the displayed profile.
	openTabs() {
		const labels = ArdiaApp.windowLabels();
		const liveWindows = ArdiaApp.app().windows;
		const [windowIds, profileIds, tabIds] = [
			liveWindows.id(),
			liveWindows.activeProfile.id(),
			liveWindows.tabs.id(),
		];
		const live = new Map();
		tabIds.forEach((ids, windowIndex) => {
			ids.forEach((id) => {
				live.set(asString(id), {
					windowId: asString(windowIds[windowIndex]),
					profileId: asString(profileIds[windowIndex]),
					sleeping: false,
				});
			});
		});
		const profiles = ArdiaFiles.profileNames();
		return ArdiaFiles.sessionTabs().map((tab) => {
			const current = live.get(tab.tabId);
			const windowId = current ? current.windowId : tab.windowId;
			return Object.assign({}, tab, current || {}, {
				space: (current && profiles.get(current.profileId)) || tab.space,
				hidden: !current,
				windowLabel: labels.get(windowId),
			});
		});
	},

	focus({ win, tabId, url, profileId, sleeping, hidden }) {
		const needsProfile = sleeping || hidden;
		if (needsProfile && (!profileId || !url)) {
			throw new Error('Invalid hidden tab action');
		}
		if (needsProfile) {
			ArdiaApp.bringForward(win);
		}
		ArdiaApp.trace(`focusing tab ${tabId} in window ${win.id()}`);
		const select = needsProfile
			? `focus (profile id ${Text.appleScriptQuote(profileId)})
  repeat with candidate in tabs of window id ${Text.appleScriptQuote(win.id())}
    if URL of candidate is ${Text.appleScriptQuote(url)} then
      focus candidate
      exit repeat
    end if
  end repeat`
			: `focus (tab id ${Text.appleScriptQuote(tabId)} of window id ${Text.appleScriptQuote(win.id())})`;
		ArdiaApp.runAppleScript(`tell application id "${BUNDLE_ID}"
  ${select}
  activate
end tell`);
	},

	focusProfile(profileId, name, windowId) {
		const profile = ArdiaApp.app().profiles.byId(profileId);
		if (windowId) {
			ArdiaApp.bringForward(ArdiaApp.app().windows.byId(windowId));
		}
		ArdiaApp.runAppleScript(`tell application id "${BUNDLE_ID}"
  try
    focus (profile id ${Text.appleScriptQuote(profileId)})
  on error
    make new window with properties {active profile:(profile id ${Text.appleScriptQuote(profileId)})}
  end try
  activate
end tell`);
		ArdiaApp.trace(`focused profile ${attempt(() => profile.name(), name)}`);
	},

	runAppleScript(source) {
		const shell = Application.currentApplication();
		shell.includeStandardAdditions = true;
		shell.doShellScript(`osascript -e ${Text.shellQuote(source)}`);
	},

	openInIncognito(move) {
		if (!ArdiaApp.isRunning()) {
			throw new Error('Ardia is not running');
		}
		const win = ArdiaApp.windows()[0];
		if (!win) {
			throw new Error('No Ardia window is open');
		}
		if (attempt(() => win.incognito(), false)) {
			return;
		}
		const tabId = move ? asString(attempt(() => win.activeTab().id(), '')) : '';
		const windowId = asString(attempt(() => win.id(), ''));
		const url = asString(attempt(() => win.url(), ''));
		if (!windowId || !url || (move && !tabId)) {
			throw new Error('The active Ardia tab has no URL or identifier');
		}
		if (!/^(?:https?|file):/i.test(url)) {
			throw new Error('Only HTTP, HTTPS, and file URLs can be opened in Incognito');
		}
		const closeSource = move
			? `\n\tclose (tab id ${Text.appleScriptQuote(tabId)} of window id ${Text.appleScriptQuote(windowId)})`
			: '';
		ArdiaApp.runAppleScript(`tell application id "${BUNDLE_ID}"
	set sourceWindow to window id ${Text.appleScriptQuote(windowId)}
	if (incognito of sourceWindow) is false then
		set privateWindow to make new window with properties {URL:${Text.appleScriptQuote(url)}, incognito:true}
		activate${closeSource}
	end if
end tell`);
		ArdiaApp.trace(`${move ? 'moved' : 'copied'} active tab to an Incognito window`);
	},

	// `open -a Ardia` opens the URL in Ardia's front window, so the front window is raised first.
	openUrl(url) {
		// URL actions originate in Alfred JSON, so only browser-safe schemes reach `open`.
		// Shell quoting prevents option/path injection, and the allowlist rejects script/data URLs.
		if (!/^(?:https?|mailto|file):/i.test(url || '')) {
			throw new Error(`Invalid URL: "${url}"`);
		}
		const win = ArdiaApp.isRunning() && ArdiaApp.windows()[0];
		if (win) {
			ArdiaApp.trace(`opening URL in window ${attempt(() => win.name(), '?')}`);
			if (!ArdiaApp.bringForward(win)) {
				attempt(() => win.activeProfile.focus());
			}
		}
		const shell = Application.currentApplication();
		shell.includeStandardAdditions = true;
		shell.doShellScript(
			`open -a ${Text.shellQuote(BROWSER)} ${Text.shellQuote(url)}`,
		);
	},
};

// ---------------------------------------------------------------------------
// Cache: Alfred's workflow cache folder, or a per-user temp folder outside Alfred
// ---------------------------------------------------------------------------

const Cache = {
	dir() {
		if (!cacheDirectory) {
			const value = $.NSProcessInfo.processInfo.environment.objectForKey(
				'alfred_workflow_cache',
			);
			cacheDirectory = value.isNil()
				? `${$.NSTemporaryDirectory().js}ardia-for-alfred`
				: value.js;
		}
		return cacheDirectory;
	},

	path: (name) => `${Cache.dir()}/${name}.json`,

	read(name) {
		const data = ArdiaFiles.readJSON(Cache.path(name));
		return data &&
			data.version === VERSION &&
			data.schema === CACHE_SCHEMA &&
			Date.now() - data.savedAt < CACHE_SECONDS * 1000
			? data.value
			: null;
	},

	writeJSON(path, value) {
		const manager = $.NSFileManager.defaultManager;
		const created =
			manager.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(
				Cache.dir(),
				true,
				$(),
				null,
			);
		if (!created) {
			throw new Error(`Unable to create cache directory: ${Cache.dir()}`);
		}
		const written = $(JSON.stringify(value)).writeToFileAtomicallyEncodingError(
			path,
			true,
			$.NSUTF8StringEncoding,
			null,
		);
		if (!written) {
			throw new Error(`Unable to write cache file: ${path}`);
		}
	},

	write(name, value) {
		Cache.writeJSON(Cache.path(name), {
			savedAt: Date.now(),
			version: VERSION,
			schema: CACHE_SCHEMA,
			value,
		});
	},

	flush() {
		const manager = $.NSFileManager.defaultManager;
		const removed = CACHE_FILES.filter((name) => {
			const path = Cache.path(name);
			if (!manager.fileExistsAtPath(path)) {
				return false;
			}
			if (!manager.removeItemAtPathError(path, null)) {
				throw new Error(`Unable to remove cache file: ${path}`);
			}
			return true;
		});
		return `Ardia cache cleared: ${removed.length}/${CACHE_FILES.length} file(s) removed (${Cache.dir()})`;
	},

	// Empty query (keyword just opened): reload and save. While typing: reuse a recent load.
	get(name, query, load) {
		const cached = query ? Cache.read(name) : null;
		if (cached) {
			return cached;
		}
		const value = load();
		Cache.write(name, value);
		return value;
	},
};

// ---------------------------------------------------------------------------
// Ardia: data files (bookmark cache, with Chromium storage as fallback)
// ---------------------------------------------------------------------------

const ArdiaFiles = {
	readJSON(path) {
		const content = $.NSString.stringWithContentsOfFileEncodingError(
			path,
			$.NSUTF8StringEncoding,
			null,
		);
		return content.isNil() ? null : attempt(() => JSON.parse(content.js));
	},

	chromiumProfiles() {
		const state = ArdiaFiles.readJSON(`${USER_DATA}/Local State`);
		const cache = state && state.profile && state.profile.info_cache;
		return cache
			? entries(cache).map(([folder, info]) => ({
					folder,
					name: (info && info.name) || folder,
				}))
			: [{ folder: 'Default', name: 'Default' }];
	},

	profileNames() {
		const session = ArdiaFiles.session();
		const names = new Map(
			entries(session.profiles).map(([id, profile]) => [
				asString(id),
				(profile && profile.name) || asString(id),
			]),
		);
		ArdiaFiles.chromiumProfiles().forEach(({ folder, name }) => {
			const profileId =
				folder === 'Default' ? 'default' : folder.replace(/^Profile\s+/, '');
			names.set(profileId, names.get(profileId) || name);
		});
		return names;
	},

	session() {
		if (!sessionData) {
			sessionData = ArdiaFiles.readJSON(`${DATA_DIR}/session.json`) || {};
		}
		return sessionData;
	},

	sessionTabs() {
		if (sessionTabData) {
			return sessionTabData;
		}
		const session = ArdiaFiles.session();
		const profiles = ArdiaFiles.profileNames();
		const tabs = Array.isArray(session.tabs) ? session.tabs : [];
		const windowIds = new Set();
		const tabsById = new Map(
			tabs.map((tab) => [asString(tab.id), tab]),
		);
		const pinOrders = new Map();
		(session.windows || []).forEach((window) => {
			const counts = new Map();
			(window.tabIds || []).forEach((id) => {
				const tabId = asString(id);
				windowIds.add(tabId);
				const tab = tabsById.get(tabId);
				if (!tab || !tab.pin || tab.pin.as !== 'row') {
					return;
				}
				const profileId = asString(tab.profileId);
				const order = counts.get(profileId) || 0;
				pinOrders.set(tabId, order);
				counts.set(profileId, order + 1);
			});
		});
		sessionTabData = tabs
			.filter(
				(tab) =>
					tab && windowIds.has(asString(tab.id)) && asString(tab.windowId),
			)
			.map((tab) => ({
				tabId: asString(tab.id),
				title: tab.customTitle || tab.title || Text.bareUrl(tab.url),
				url: tab.url || '',
				space: profiles.get(asString(tab.profileId)) || asString(tab.profileId),
				windowId: asString(tab.windowId),
				sleeping: tab.page && tab.page.kind === 'asleep',
				pinned: Boolean(tab.pin && tab.pin.as === 'row'),
				pinAs: (tab.pin && tab.pin.as) || '',
				order: pinOrders.get(asString(tab.id)),
				profileId: asString(tab.profileId),
			}));
		return sessionTabData;
	},

	bookmarks() {
		const cache = ArdiaFiles.readJSON(`${DATA_DIR}/bookmarks-cache.json`);
		if (
			cache &&
			cache.version === 1 &&
			cache.trees &&
			typeof cache.trees === 'object'
		) {
			const trees = entries(cache.trees);
			const names = ArdiaFiles.profileNames();
			return flatMap(trees, ([profileId, roots]) =>
				ArdiaFiles.flattenTree(
					roots || [],
					trees.length > 1
						? [names.get(profileId || 'default') || profileId || 'Default']
						: [],
				),
			);
		}

		const files = ArdiaFiles.chromiumProfiles()
			.map((profile) => ({
				profile,
				roots: attempt(
					() =>
						ArdiaFiles.readJSON(`${USER_DATA}/${profile.folder}/Bookmarks`)
							.roots,
					{},
				),
			}))
			.filter(({ roots }) => roots);
		return flatMap(files, ({ profile, roots }) =>
			flatMap(entries(roots), ([, node]) =>
				ArdiaFiles.flatten(
					(node && node.children) || [],
					files.length > 1 ? [profile.name] : [],
				),
			),
		);
	},

	flattenTree(nodes, path = []) {
		const byId = new Map(
			nodes
				.filter((node) => node && node.id)
				.map((node) => [asString(node.id), node]),
		);
		const roots = nodes.filter((node) => node && node.parentId == null);
		const visited = new Set();
		const visit = (node, currentPath, depth) => {
			if (!node || depth > 64 || visited.has(asString(node.id))) {
				return [];
			}
			visited.add(asString(node.id));
			const title = node.title || node.name || '';
			const kind = node.kind || node.type;
			if (kind === 'folder') {
				return flatMap(node.children || [], (child) =>
					visit(
						typeof child === 'object' ? child : byId.get(asString(child)),
						[...currentPath, title],
						depth + 1,
					),
				);
			}
			return node.url
				? [
						{
							title: title || Text.bareUrl(node.url),
							url: node.url,
							path: currentPath.filter(Boolean),
						},
					]
				: [];
		};
		return flatMap(roots, (root) => visit(root, path, 0));
	},

	flatten: (nodes, path = []) =>
		flatMap(nodes, (node) => {
			const kind = node.kind || node.type;
			const title = node.title || node.name || '';
			if (kind === 'folder' && node.children) {
				return ArdiaFiles.flatten(node.children, [...path, title]);
			}
			return (kind === 'url' || (kind === undefined && node.url)) && node.url
				? [
						{
							title: title || Text.bareUrl(node.url),
							url: node.url,
							path: path.filter(Boolean),
						},
					]
				: [];
		}),
};

// ---------------------------------------------------------------------------
// Alfred: result format
// ---------------------------------------------------------------------------

const Alfred = {
	output: (items) => JSON.stringify({ items }),

	message: (title, subtitle = '') => ({ title, subtitle, valid: false }),

	notify: (title, message) =>
		attempt(() => {
			const application = Application.currentApplication();
			application.includeStandardAdditions = true;
			application.displayNotification(message, { withTitle: title });
		}, null),

	notRunning: () => ({
		title: `${BROWSER} is not running`,
		subtitle: `Press Enter to launch ${BROWSER}`,
		arg: JSON.stringify({ type: 'launch' }),
	}),

	// Row pointing to a page: Enter runs the action, Ctrl+Enter copies the URL
	urlItem: ({ uid, title, subtitle, url, action }) => ({
		uid,
		title,
		subtitle,
		arg: JSON.stringify(action),
		quicklookurl: url,
		text: { copy: url, largetype: title },
		mods: {
			'cmd+shift': { arg: url, subtitle: 'Copy URL to clipboard' },
		},
	}),

	// Every query word must appear in the row's search text. Always at least one row,
	// otherwise Alfred falls back to its default web searches (Google…).
	filter(entries, query, emptyTitle) {
		const words = Text.normalize(query).split(/\s+/).filter(Boolean);
		const items = entries
			.filter(({ search }) => words.every((word) => search.includes(word)))
			.map(({ item }) => item);
		return items.length
			? items
			: [Alfred.message(emptyTitle, query ? `Nothing matches "${query}"` : '')];
	},
};

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const Text = {
	// Lowercase without accents, so "reseau" finds "Réseau"
	normalize: (text) =>
		asString(text)
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.toLowerCase(),

	bareUrl: (url) => asString(url).replace(/^\w+:\/\//, ''),

	decode: (text) => attempt(() => decodeURIComponent(text), text),

	searchable: (...parts) =>
		Text.normalize(
			parts.map((part) => Text.decode(Text.bareUrl(part))).join(' '),
		),

	shellQuote: (text) => `'${asString(text).replace(/'/g, "'\\''")}'`,

	appleScriptQuote: (text) =>
		`"${asString(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
};
