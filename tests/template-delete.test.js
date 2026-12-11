import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db } from '../server/db.js';
import { app } from '../server/index.js';

const USED_TEMPLATE_ID = 'tpl_test_delete_used';
const UNUSED_TEMPLATE_ID = 'tpl_test_delete_unused';
const SESSION_ID = 'sess_test_delete_template';

function insertTemplate(id) {
  db.prepare(`
    INSERT INTO templates (id, nama, file_png, jumlah_slot, aktif, slots_json)
    VALUES (?, ?, ?, 1, 1, ?)
  `).run(id, `Test ${id}`, `${id}.png`, JSON.stringify([{ x: 0, y: 0, w: 100, h: 100 }]));
}

function cleanUp() {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(SESSION_ID);
  db.prepare('DELETE FROM templates WHERE id IN (?, ?)').run(USED_TEMPLATE_ID, UNUSED_TEMPLATE_ID);
}

describe('DELETE /api/templates/:id', () => {
  let server = null;
  let baseUrl = '';

  beforeAll(async () => {
    cleanUp();
    insertTemplate(USED_TEMPLATE_ID);
    insertTemplate(UNUSED_TEMPLATE_ID);
    db.prepare(`
      INSERT INTO sessions (id, token, template_id, status, dibuat_pada)
      VALUES (?, ?, ?, 'done', ?)
    `).run(SESSION_ID, 'token_test_delete_template', USED_TEMPLATE_ID, new Date().toISOString());

    await new Promise((resolvePromise) => {
      server = app.listen(0, () => {
        baseUrl = `http://localhost:${server.address().port}`;
        resolvePromise();
      });
    });
  });

  afterAll(async () => {
    if (server) {
      await new Promise((res) => server.close(res));
    }
    cleanUp();
  });

  async function listTemplateIds(query = '') {
    const res = await fetch(`${baseUrl}/api/templates${query}`);
    const body = await res.json();
    return body.data.map((t) => t.id);
  }

  it('deletes a template that past sessions used, keeping their history intact', async () => {
    const res = await fetch(`${baseUrl}/api/templates/${USED_TEMPLATE_ID}`, { method: 'DELETE' });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(await listTemplateIds('?all=true')).not.toContain(USED_TEMPLATE_ID);
    expect(await listTemplateIds()).not.toContain(USED_TEMPLATE_ID);

    // Reports still resolve the template name for the old session.
    const row = db.prepare(`
      SELECT t.nama FROM sessions s LEFT JOIN templates t ON s.template_id = t.id WHERE s.id = ?
    `).get(SESSION_ID);
    expect(row.nama).toBe(`Test ${USED_TEMPLATE_ID}`);
  });

  it('removes an unused template completely', async () => {
    const res = await fetch(`${baseUrl}/api/templates/${UNUSED_TEMPLATE_ID}`, { method: 'DELETE' });

    expect(res.status).toBe(200);
    expect(db.prepare('SELECT id FROM templates WHERE id = ?').get(UNUSED_TEMPLATE_ID)).toBeUndefined();
  });

  it('returns 404 when deleting an already deleted template', async () => {
    const res = await fetch(`${baseUrl}/api/templates/${USED_TEMPLATE_ID}`, { method: 'DELETE' });
    expect(res.status).toBe(404);
  });
});
