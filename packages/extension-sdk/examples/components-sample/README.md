# Components sample: five panels drawn with BuildDog's own controls

A sample of components panels (`"ui": "components"`): each panel's module
renders a tree of BuildDog's components, and BuildDog draws them with its own
controls, in light and dark, with its keyboard and focus rules. There is no
HTML, no CSS and no build step: BuildDog compiles the `.tsx` as written.

- **Counter** (`src/counter.tsx`): a count in a `persist: 'plugin'` atom, so
  BuildDog keeps it across restarts, the same in every workspace. Its
  `src/counter.check.ts` names the states `check` renders it in: fresh,
  pressed before, and dark.
- **Request form** (`src/form.tsx`): an Input, a Select and a Switch, with
  BuildDog owning what the person types. The draft is a keyed memory atom, so a
  save while the folder is loaded for development keeps half-typed text.
- **Files** (`src/files.tsx`): a sortable, selectable Table and a Tree. The
  panel holds the sort and the selection and hands the rows over in order.
- **Task board** (`src/board.tsx`): a Board of four lanes over a
  StackedProgress. A card moves by drag, or by Option and an arrow key (Alt
  off macOS), and the panel applies each `onMove` to its own lanes. Done
  refuses cards dropped on it, and the foot of To do adds a card. The cards
  carry the agent that works on them and the state of their pull request.
- **Planner** (`src/planner.tsx`): tasks to hand to an agent. A Menu opens
  from a button to add a task or clear the done ones, and each row has a
  context menu, opened by a right-click or Shift+F10. A Dialog asks for a new
  task: its title, the agent and model from BuildDog's own picker, which lists
  what this machine can run, and a moment to start at. Pressing a row opens a
  Drawer that shows the task in full, its title wrapping.

Load it as a development folder, from this folder, and approve it once in
BuildDog's window:

```sh
npx --no-install builddog-extension dev load .
npx --no-install builddog-extension check .     # renders each panel, once per scenario
npx --no-install builddog-extension shot . --panel files
```

It asks for no permissions. The `components` guide topic is the reference;
the SDK's tests load this folder, render every panel and use each one as the
person would (`test/components-sample.test.ts`).
