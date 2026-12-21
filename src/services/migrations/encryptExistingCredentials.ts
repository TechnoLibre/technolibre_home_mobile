import { DatabaseService } from "../databaseService";
import { MigrationResult } from "../migrationService";
import { encryptCredential, isEncrypted } from "../../utils/cryptoUtils";

/**
 * Encrypts existing plaintext credentials in applications and servers tables
 * using AES-256-GCM secondary encryption.
 *
 * Returns one entity count, `encrypted`: `migrated` is the number of values
 * encrypted, `skipped` the number of credential values left as they were
 * (empty or already encrypted).
 */
export async function encryptExistingCredentials(db: DatabaseService): Promise<MigrationResult> {
  let migrated = 0;
  let skipped = 0;

  // Appends the SET clause and encrypted value of one column when its value is plaintext, else counts it skipped
  const encryptColumn = async (
    column: string, value: string | null, updates: string[], values: string[],
  ): Promise<void> => {
    if (value && !isEncrypted(value)) {
      updates.push(`${column} = ?`);
      values.push(await encryptCredential(value));
      migrated++;
    } else {
      skipped++;
    }
  };

  // Encrypt application passwords and NTFY tokens
  const apps = await db.rawQuery("SELECT url, username, password, ntfy_token FROM applications");
  for (const row of apps) {
    const updates: string[] = [];
    const values: string[] = [];

    await encryptColumn("password", row.password, updates, values);
    await encryptColumn("ntfy_token", row.ntfy_token, updates, values);

    if (updates.length > 0) {
      values.push(row.url, row.username);
      await db.rawRun(
        `UPDATE applications SET ${updates.join(", ")} WHERE url = ? AND username = ?`,
        values
      );
    }
  }

  // Encrypt server passwords, private keys, and passphrases
  const servers = await db.rawQuery("SELECT host, username, password, private_key, passphrase FROM servers");
  for (const row of servers) {
    const updates: string[] = [];
    const values: string[] = [];

    await encryptColumn("password", row.password, updates, values);
    await encryptColumn("private_key", row.private_key, updates, values);
    await encryptColumn("passphrase", row.passphrase, updates, values);

    if (updates.length > 0) {
      values.push(row.host, row.username);
      await db.rawRun(
        `UPDATE servers SET ${updates.join(", ")} WHERE host = ? AND username = ?`,
        values
      );
    }
  }

  return { counts: { encrypted: { migrated, skipped } } };
}
