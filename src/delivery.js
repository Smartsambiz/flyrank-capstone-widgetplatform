import { requireAuth } from "./auth.js";

function publicWidget(widget) {
  return {
    id: widget.id,
    type: widget.type,
    title: widget.title,
    description: widget.description,
    fields: widget.fields,
    buttonText: widget.buttonText,
    displayOptions: widget.displayOptions,
  };
}

function notFound(response) {
  return response.status(404).json({
    status: 404,
    error: "Not Found",
    message: "Widget not found.",
    details: [],
  });
}

export function registerWidgetDeliveryRoutes(app, db) {
  app.get("/api/widgets/:id/embed", requireAuth, async (request, response, next) => {
    try {
      const widget = await db.widget.findFirst({
        where: {
          id: request.params.id,
          tenantId: request.auth.tenantId,
        },
      });

      if (!widget) {
        return notFound(response);
      }

      return response.status(200).json({
        widgetId: widget.id,
        snippet: `<script src="${getWidgetOrigin(request)}/widgets/widget.v1.js?id=${encodeURIComponent(widget.id)}"></script>`,
        scriptUrl: `${getWidgetOrigin(request)}/widgets/widget.v1.js?id=${encodeURIComponent(widget.id)}`,
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/widgets/:id/config", async (request, response, next) => {
    try {
      const widget = await db.widget.findFirst({
        where: {
          id: request.params.id,
          isActive: true,
        },
      });

      if (!widget) {
        return notFound(response);
      }

      response.set("Cache-Control", "public, max-age=60");
      response.set("Access-Control-Allow-Origin", "*");
      return response.status(200).json(publicWidget(widget));
    } catch (error) {
      return next(error);
    }
  });

  app.get("/widgets/widget.v1.js", (_request, response) => {
    response.set("Content-Type", "application/javascript; charset=utf-8");
    response.set("Cache-Control", "public, max-age=31536000, immutable");
    response.set("Access-Control-Allow-Origin", "*");
    response.send(`(function () {
  "use strict";

  var script = document.currentScript;
  var widgetId = script && script.dataset.widgetId
    ? script.dataset.widgetId
    : new URL(script ? script.src : window.location.href).searchParams.get("id");

  if (!widgetId) {
    console.warn("Embeddable widget: missing widget id");
    return;
  }

  var apiOrigin = script && script.dataset.apiOrigin
    ? script.dataset.apiOrigin
    : new URL(script.src).origin;

  fetch(apiOrigin + "/api/widgets/" + encodeURIComponent(widgetId) + "/config")
    .then(function (result) {
      if (!result.ok) throw new Error("Widget config could not be loaded");
      return result.json();
    })
    .then(renderWidget)
    .catch(function (error) {
      console.error("Embeddable widget:", error.message);
    });

  function renderWidget(config) {
    var mountId = "flyrank-widget-" + config.id;
    var existing = document.getElementById(mountId);
    var mount = existing || document.createElement("div");

    mount.id = mountId;
    mount.style.cssText = "max-width:420px;font-family:Arial,sans-serif;";

    var heading = document.createElement("h2");
    heading.textContent = config.title;
    mount.appendChild(heading);

    if (config.description) {
      var description = document.createElement("p");
      description.textContent = config.description;
      mount.appendChild(description);
    }

    var form = document.createElement("form");
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var formData = new FormData(form);
      var values = {};
      config.fields.forEach(function (field) {
        values[field.name] = formData.get(field.name);
      });

      var status = document.createElement("p");
      status.textContent = "Sending...";
      mount.appendChild(status);

      fetch(apiOrigin + "/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          widgetId: config.id,
          values: values,
          website: formData.get("website") || "",
          idempotencyKey: window.crypto && window.crypto.randomUUID
            ? window.crypto.randomUUID()
            : String(Date.now()) + "-" + String(Math.random())
        })
      }).then(function (result) {
        if (!result.ok) throw new Error("Submission was rejected");
        return result.json();
      }).then(function () {
        status.textContent = "Thank you. Your submission was received.";
        form.reset();
      }).catch(function (error) {
        status.textContent = error.message;
      });
    });

    var honeypot = document.createElement("input");
    honeypot.name = "website";
    honeypot.type = "text";
    honeypot.autocomplete = "off";
    honeypot.tabIndex = -1;
    honeypot.setAttribute("aria-hidden", "true");
    honeypot.style.cssText = "position:absolute;left:-10000px;width:1px;height:1px;";
    form.appendChild(honeypot);

    config.fields.forEach(function (field) {
      var label = document.createElement("label");
      label.textContent = field.label;
      label.style.cssText = "display:block;margin:12px 0;";

      var input = field.type === "textarea"
        ? document.createElement("textarea")
        : document.createElement("input");
      input.name = field.name;
      input.required = field.required;
      if (input instanceof HTMLInputElement) input.type = field.type;
      label.appendChild(input);
      form.appendChild(label);
    });

    var button = document.createElement("button");
    button.type = "submit";
    button.textContent = config.buttonText;
    form.appendChild(button);
    mount.appendChild(form);

    if (!existing) {
      (document.body || document.documentElement).appendChild(mount);
    }
  }
})();`);
  });
}

function getWidgetOrigin(request) {
  const configured = process.env.WIDGET_PUBLIC_URL?.replace(/\/$/, "");
  if (configured) return configured;

  const forwardedProto = request.headers["x-forwarded-proto"];
  const protocol = forwardedProto || request.protocol;
  return `${protocol}://${request.get("host")}`;
}
