import type { ProjectsApi } from "../api/projects";
import type { StudioProject } from "../../../packages/studio-protocol/src/public";

// The projects of the screenshot harness's fake desktop, one in each state
// that a row draws differently. Storefront's chat is the checkout one of
// `fakeConversations.ts`, and Weather has no chat yet, so opening it shows the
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

let projects: StudioProject[] = [
  project("Storefront", { glyph: "cube", hue: 45 }, { state: "question", working: 1 }, { chatId: "ws-mockup", agentId: "agent-mockup", sortOrder: 1 }),
  project("Handbook", { glyph: "book", hue: 205 }, { state: "working", working: 2 }, { sortOrder: 2 }),
  project("Weather", { glyph: "cloud", hue: 295 }, { state: "new", working: 0 }, { repositories: ["/Users/dev/code/mobile"], sortOrder: 3 }),
];

const laptop: ProjectsApi = {
  list: async () => projects,
  async create(choices) {
    const made: StudioProject = {
      ...project(choices.name, choices, { state: "new", working: 0 }, { ...choices, createdAt: Date.now() }),
      id: `project-made-${projects.length}`,
    };
    projects = [made, ...projects];
    return { ok: true, data: made };
  },
  async update(id, choices) {
    projects = projects.map((held) => (held.id === id ? { ...held, ...choices } : held));
    return { ok: true, data: projects.find((held) => held.id === id)! };
  },
  async delete(id) {
    projects = projects.filter((held) => held.id !== id);
    return { ok: true, data: {} };
  },
};

/** The other fixture desktop keeps none. */
export const fakeProjectsApi = (deviceId: string): ProjectsApi =>
  deviceId === "dev_verify" ? laptop : { ...laptop, list: async () => [] };
