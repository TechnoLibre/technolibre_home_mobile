// Registration of the writers the app ships with: each pure writer logic is
// joined here to its Owl editor, then added to the registry the write screen
// reads.

import { registerWriter } from "../../../../services/nfc/writerRegistry";
import { contactWriter } from "../../../../services/nfc/writers/contact";
import { copyWriter } from "../../../../services/nfc/writers/copy";
import { geoWriter } from "../../../../services/nfc/writers/geo";
import { jsonWriter } from "../../../../services/nfc/writers/json";
import { linkWriter } from "../../../../services/nfc/writers/link";
import { noteWriter } from "../../../../services/nfc/writers/note";
import { textWriter } from "../../../../services/nfc/writers/text";
import { ContactWriterEditor } from "./contact_editor";
import { CopyWriterEditor } from "./copy_editor";
import { GeoWriterEditor } from "./geo_editor";
import { JsonWriterEditor } from "./json_editor";
import { LinkWriterEditor } from "./link_editor";
import { NoteWriterEditor } from "./note_editor";
import { TextWriterEditor } from "./text_editor";

/**
 * Registers the built-in writers. Idempotent: the registry replaces a writer
 * registered again under the same id, so every call leaves the same list.
 */
export function registerBuiltinWriters(): void {
	registerWriter({ ...contactWriter, editor: ContactWriterEditor });
	registerWriter({ ...noteWriter, editor: NoteWriterEditor });
	registerWriter({ ...textWriter, editor: TextWriterEditor });
	registerWriter({ ...linkWriter, editor: LinkWriterEditor });
	registerWriter({ ...jsonWriter, editor: JsonWriterEditor });
	registerWriter({ ...geoWriter, editor: GeoWriterEditor });
	registerWriter({ ...copyWriter, editor: CopyWriterEditor });
}
