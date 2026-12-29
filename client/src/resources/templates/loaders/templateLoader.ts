import { StoryTemplate, TemplateMetadata } from "core/types";
import { templateApi } from "../templateApi";
import { Logger } from "shared/logger";
import { InvalidTemplateError } from "./templateLoadErrors";

/**
 * Loader for a single template with full content (for editing)
 * Uses the /templates/full/:id endpoint which requires edit access
 */
export async function templateLoader(templateId: string): Promise<{
  template: StoryTemplate | null;
}> {
  try {
    Logger.App.log(`Loading full template content for ${templateId}`);
    const template = await templateApi.getTemplate(templateId);
    Logger.App.log(`Loaded full template: ${template.title}`);
    return { template };
  } catch (error) {
    Logger.App.error(`Failed to load full template ${templateId}`, error);
    return { template: null };
  }
}

/**
 * Loader for template configuration (metadata + configuration options)
 * Uses metadata endpoint which now includes difficulty levels
 */
export async function configurableTemplateLoader(templateId: string): Promise<{
  template: TemplateMetadata | null;
}> {
  try {
    Logger.App.log(`Loading configurable template data for ${templateId}`);

    // Get metadata (now includes difficulty levels)
    const metadata = await templateApi.getTemplateMetadata(templateId);

    // Validate template has required properties for configuration
    if (
      !metadata.id ||
      metadata.playerCountMin === undefined ||
      metadata.playerCountMax === undefined
    ) {
      Logger.App.error(
        `Template ${templateId} has invalid configuration data`,
        metadata
      );
      throw new InvalidTemplateError(
        `Template configuration is invalid. Missing required player count information.`
      );
    }

    Logger.App.log(
      `Loaded configurable template: ${metadata.title} with ${
        metadata.difficultyLevels?.length || 0
      } difficulty levels`
    );
    return { template: metadata };
  } catch (error) {
    Logger.App.error(
      `Failed to load configurable template ${templateId}`,
      error
    );

    // The route's error boundary tells the visitor what went wrong
    // (describeTemplateError)
    throw error;
  }
}
