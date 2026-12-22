// Registration of the writers the app ships with: each pure writer logic is
// joined here to its Owl editor, then added to the registry the write screen
// reads.

import { registerWriter } from "../../../../services/card/writerRegistry";
import { contactWriter } from "../../../../services/card/writers/contact";
import { copyWriter } from "../../../../services/card/writers/copy";
import { geoWriter } from "../../../../services/card/writers/geo";
import { jsonWriter } from "../../../../services/card/writers/json";
import { linkWriter } from "../../../../services/card/writers/link";
import { mediaWriter } from "../../../../services/card/writers/media";
import { noteWriter } from "../../../../services/card/writers/note";
import { textWriter } from "../../../../services/card/writers/text";
import { wifiWriter } from "../../../../services/card/writers/wifi";
import { ContactWriterEditor } from "./contact_editor";
import { CopyWriterEditor } from "./copy_editor";
import { GeoWriterEditor } from "./geo_editor";
import { JsonWriterEditor } from "./json_editor";
import { LinkWriterEditor } from "./link_editor";
import { MediaWriterEditor } from "./media_editor";
import { NoteWriterEditor } from "./note_editor";
import { TextWriterEditor } from "./text_editor";
import { WifiWriterEditor } from "./wifi_editor";

/**
 * Registers the built-in writers. Idempotent: the registry replaces a writer
 * registered again under the same id, so every call leaves the same list.
 */
export function registerBuiltinWriters(): void {
	registerWriter({ ...contactWriter, editor: ContactWriterEditor });
	registerWriter({ ...noteWriter, editor: NoteWriterEditor });
	registerWriter({ ...mediaWriter, editor: MediaWriterEditor });
	registerWriter({ ...textWriter, editor: TextWriterEditor });
	registerWriter({ ...linkWriter, editor: LinkWriterEditor });
	registerWriter({ ...jsonWriter, editor: JsonWriterEditor });
	registerWriter({ ...geoWriter, editor: GeoWriterEditor });
	registerWriter({ ...wifiWriter, editor: WifiWriterEditor });
	registerWriter({ ...copyWriter, editor: CopyWriterEditor });
}
