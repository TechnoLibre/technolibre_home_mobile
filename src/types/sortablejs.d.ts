// @types/sortablejs describes only the CommonJS `export = Sortable`. The ESM
// build that Vite bundles (modular/sortable.esm.js) also exports the class by
// name, which is the form the app imports and the test mocks provide.
import SortableClass from "sortablejs";

declare module "sortablejs" {
    export const Sortable: typeof SortableClass;
    export type Sortable = SortableClass;
}
