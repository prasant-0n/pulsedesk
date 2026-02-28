import { Controller, Get, Header, HttpCode, HttpStatus, NotFoundException } from '@nestjs/common';
import { buildOpenApiDocument } from '@pulsedesk/shared';

@Controller('api/v1')
export class OpenApiController {
  private readonly spec = buildOpenApiDocument();

  @Get('openapi.json')
  @HttpCode(HttpStatus.OK)
  openapiJson() {
    if (process.env.NODE_ENV === 'production' && process.env.SWAGGER_ENABLED === 'false') {
      throw new NotFoundException({ code: 'DOCS_DISABLED', message: 'API docs disabled.' });
    }
    return this.spec;
  }

  @Get('docs')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/html; charset=utf-8')
  docsHtml(): string {
    if (process.env.NODE_ENV === 'production' && process.env.SWAGGER_ENABLED === 'false') {
      throw new NotFoundException({ code: 'DOCS_DISABLED', message: 'API docs disabled.' });
    }

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PulseDesk AI — OpenAPI 3.1 Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: '/api/v1/openapi.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`;
  }
}
