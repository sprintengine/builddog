import type { ProjectsApi } from "../api/projects";
import type { StudioProject, StudioProjectRoutine } from "../../../packages/studio-protocol/src/public";

// The projects of the screenshot harness's fake desktop, one in each state
// that a row draws differently. Storefront's chat is the checkout one of
// `fakeConversations.ts`, Handbook's threads run on other machines, and Weather has no chat yet, so opening it shows the
// page that starts one. What is made, changed or deleted here lasts as long
// as the page.

const DAY = 86_400_000;
const project = (
  name: string,
  look: Pick<StudioProject, "glyph" | "hue">,
  work: StudioProject["work"],
  more: Partial<StudioProject> = {},
): StudioProject => ({
  id: `project-${name.toLowerCase()}`,
  slug: name.toLowerCase(),
  name,
  ...look,
  repositories: ["/Users/dev/code/multicode"],
  createdAt: Date.now() - 3 * DAY,
  updatedAt: Date.now() - DAY,
  sortOrder: 0,
  work,
  ...more,
});

const routine = (
  id: string,
  title: string,
  cron: string,
  more: Partial<StudioProjectRoutine>,
): StudioProjectRoutine => ({
  id,
  title,
  about: "Look at each open pull request. Start a thread for the ones that need work.",
  schedule: { cron, timezone: "Europe/London" },
  pausedAt: null,
  nextAt: null,
  lastRun: null,
  ...more,
});

let projects: StudioProject[] = [
  project("Storefront", { glyph: "cube", hue: 45 }, { state: "question", working: 1 }, {
    chatId: "ws-mockup",
    agentId: "agent-mockup",
    sortOrder: 1,
    repositories: ["/Users/dev/code/multicode", "/Users/dev/code/mobile"],
    routines: [
      routine("prs", "Check the open pull requests", "0 9 * * 1-5", { nextAt: Date.now() + 5 * 3_600_000 }),
      routine("deps", "Update the dependencies", "0 7 * * 1", { pausedAt: Date.now() - DAY }),
    ],
  }),
  project("Handbook", { glyph: "book", hue: 205 }, { state: "question", working: 1 }, {
    chatId: "ws-handbook",
    agentId: "agent-handbook",
    sortOrder: 2,
    // They run on other machines, where each is an ordinary chat.
    threadsElsewhere: [
      { environmentId: "env-mac-mini", chatId: "ws-links", agentId: "thread-links" },
      { environmentId: "env-mac-mini", chatId: "ws-artifacts", agentId: "agent-artifacts" },
      { environmentId: "env-build-box", chatId: "ws-installer", agentId: "thread-installer" },
    ],
  }),
  project("Weather", { glyph: "cloud", hue: 295 }, { state: "new", working: 0 }, { picture: "weather", repositories: ["/Users/dev/code/mobile"], sortOrder: 3 }),
];

function routinesChanged(id: string, change: (routines: StudioProjectRoutine[]) => StudioProjectRoutine[]) {
  projects = projects.map((held) => (held.id === id ? { ...held, routines: change(held.routines ?? []) } : held));
  return { ok: true as const, data: {} };
}

// A made-up picture, which a project here wears once it is given any.
const PICTURE = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#0f4c5c" d="M0 0h64v64H0z"/><path fill="#fb8b24" d="M12 26h40l-4 26H16z"/><path fill="none" stroke="#ffe5c2" stroke-width="4" d="M22 30v-8a10 10 0 0 1 20 0v8"/></svg>')}`;

const laptop: ProjectsApi = {
  list: async () => projects,
  picture: async () => PICTURE,
  async create({ picture, ...choices }) {
    const made: StudioProject = {
      ...project(choices.name, choices, { state: "new", working: 0 }, { ...choices, ...(picture ? { picture: "made" } : {}), createdAt: Date.now() }),
      id: `project-made-${projects.length}`,
    };
    projects = [made, ...projects];
    return { ok: true, data: made };
  },
  async update(id, { picture, ...choices }) {
    const look = picture === undefined ? {} : { picture: picture ? "changed" : undefined };
    projects = projects.map((held) => (held.id === id ? { ...held, ...choices, ...look } : held));
    return { ok: true, data: projects.find((held) => held.id === id)! };
  },
  async delete(id) {
    projects = projects.filter((held) => held.id !== id);
    return { ok: true, data: {} };
  },
  pauseRoutine: async (id, routineId, paused) =>
    routinesChanged(id, (routines) =>
      routines.map((held) => (held.id === routineId ? { ...held, pausedAt: paused ? Date.now() : null } : held)),
    ),
  deleteRoutine: async (id, routineId) =>
    routinesChanged(id, (routines) => routines.filter((held) => held.id !== routineId)),
};

/** The other fixture desktop keeps none. */
export const fakeProjectsApi = (deviceId: string): ProjectsApi =>
  deviceId === "dev_verify" ? laptop : { ...laptop, list: async () => [] };
