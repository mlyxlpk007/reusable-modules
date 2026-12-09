# Source and dependency notices

This module is extracted from the project-authored scene/video integration in
Sports Digital Twin, at the repository owner's request. It is distributed under
the reusable-modules repository's Apache-2.0 license (see LICENSE).

The exported UE plugin retains its `SportsTwinRuntime` module and class names so
that the original implemented call paths remain traceable. It omits basketball
rules, team/roster data, player meshes, motion datasets, arena models, customer
configuration, credentials, compiled binaries and generated Unreal assets.

Unreal Engine, Pixel Streaming 2, and the supplied signalling/SFU implementations
are host dependencies, not included engine source or binaries. Obtain them under
their respective upstream terms. The web preparation script copies a matching
Epic frontend from the host's own UE installation into an ignored runtime vendor
folder and preserves its applicable notices. That generated vendor bundle is not
part of this module's published source. See web/README.md.

The control library uses .NET / ASP.NET Core framework APIs. The demonstration
store is in-memory; production authentication, persistence, media-server
deployment and network access policy are supplied by the integrating host.
