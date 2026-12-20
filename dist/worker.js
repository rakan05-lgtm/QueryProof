'use strict';
// This worker is terminated by the UI after one script, even on failure.
importScripts('lab.js');
self.onmessage = async ({ data: input }) => {
  // Consume one message only, even while an engine is loading.
  self.onmessage = null;
  try {
    if (typeof input?.dialect !== 'string' || !Object.hasOwn(QPLab.engines, input.dialect)) {
      throw Object.assign(new Error('Unknown SQL engine.'), { ar: 'محرّك غير معروف.' });
    }
    const lib = {};
    if (input.dialect === 'postgresql') {
      lib.PGlite = (await import('./pg/index.js')).PGlite;
    } else if (input.dialect === 'sqlite') {
      importScripts('assets/sql-asm.js', 'engine.js');
      lib.SQL = await initSqlJs();
      lib.proof = QueryProof;
    } else {
      importScripts('assets/parser.js');
      lib.Parser = self.Parser;
    }
    self.postMessage({ type: 'ready' });
    const result = await QPLab.run(input, lib);
    self.postMessage({ result });
  } catch (e) {
    const { message, ar, stage, line, number, kind } = e ?? {};
    self.postMessage({
      error: { message: String(message || e || 'Worker error'), ar, stage, line, number, kind },
    });
  }
};
