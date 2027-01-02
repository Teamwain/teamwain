// core/office/has-file.mjs - CH22, CH23: does the project get `office.yml` (the company desk from the page of the project, OFFICE_WORKFLOWS of core/init/workflows.mjs)?
// A project of the setup wizard has it from the start, asleep until somebody asks for the desk: nobody has to switch it on, no program and no AI. Elsewhere only `office.actions: true` installs it. `false` = never.
// Also a public one: the template repository carries the file for everybody, so it has to be recorded and renewed like the other workflows. The workflow itself refuses to work in a project that is not private.
import { BEGINNER_REPO_REF } from '#core/github/ruleset.mjs';

export const hasOfficeFile = (config) => config.office?.actions ?? config.workflows?.repoRef === BEGINNER_REPO_REF;
