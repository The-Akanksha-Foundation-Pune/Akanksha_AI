// Export module: turns an answer into a Word document (docx.js) or a few slides (pptx.js). Routes only, no tools.
import { Router } from 'express';
import docx from './docx.js';
import pptx from './pptx.js';

const router = Router();
router.use(docx);
router.use(pptx);

export default {
  name: 'export',
  order: 90,
  routes: router,
};
