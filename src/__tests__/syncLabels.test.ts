import { describe, it, expect } from "vitest";
import { recordName, serverShortName } from "../utils/syncLabels";
import { t } from "../i18n";

describe("serverShortName", () => {
  it("keeps only the host of an http(s) url", () => {
    expect(serverShortName("https://odoo.example.com")).toBe("odoo.example.com");
    expect(serverShortName("http://odoo.example.com:8069/")).toBe("odoo.example.com:8069");
    expect(serverShortName("https://user@odoo.example.com/web?db=x")).toBe("odoo.example.com");
  });

  it("leaves a name the user gave unchanged", () => {
    expect(serverShortName("  Bureau  ")).toBe("Bureau");
    expect(serverShortName("")).toBe("");
  });
});

describe("recordName", () => {
  const fake = (key: string, params?: Record<string, string | number>) =>
    key === "label.sync_date_record_project_task" ? `la tâche #${params?.id}` : key;

  it("names a record through its model's key", () => {
    expect(recordName(fake, "project.task", 61)).toBe("la tâche #61");
  });

  it("falls back to the technical model for a model without a key", () => {
    expect(recordName(fake, "hr.employee", 7)).toBe("hr.employee #7");
  });

  it("has a key for every kind of record a note creates", () => {
    for (const model of ["project.task", "crm.lead", "account.move"]) {
      expect(recordName(t, model, 1)).not.toBe(`${model} #1`);
    }
  });
});
