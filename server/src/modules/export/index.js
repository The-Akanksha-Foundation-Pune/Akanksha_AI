// Export module: Word, Excel, slides and PDF from an answer, created ONLY when the person clicks a download
// button under it (user request, 8 Dec 2026). The model never creates files: the create_* tools added on
// 8 Dec 2026 were removed the same day because they made the model write every file's body a second time, on
// its own guess that a file was wanted. Slides get one planning call at click time (plan.js), nothing else uses a model.
// Switch off with module.export.enabled = 0.
import { Router } from 'express';
import docx from './docx.js';
import pptx from './pptx.js';
import xlsx from './xlsx.js';
import pdf from './pdf.js';
import page from './page.js';
import revise from './revise.js';

const router = Router();
router.use(docx);
router.use(pptx);
router.use(xlsx);
router.use(pdf);
router.use(page);
router.use(revise);

export default {
  name: 'export',
  order: 25,

  // One short line so a typed "make this a PPT" gets a useful reply instead of a made-up file.
  prompt: () => [{
    text:
      'Files: you cannot create Word, Excel, PDF, slide or web page files. If the person asks for one, answer the question as usual and say in one sentence ' +
      'that the Download buttons under the answer make Word, Excel, slides, a web page or PDF from it.',
  }],

  routes: router,
};
