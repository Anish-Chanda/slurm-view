import { Router } from 'express';
import { createUiSettingsHandler } from '../../handlers/ui-settings.js';

function createUiSettingsRouter(myJobsUsername?: string | null): Router {
  const router = Router();
  router.get('/', createUiSettingsHandler(myJobsUsername));
  return router;
}

export { createUiSettingsRouter };
