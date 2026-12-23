import { createBrowserRouter } from "react-router";
import { base, list } from "./sample";
import { Detail, Directory, Missing } from "./Records";
import { Workspace } from "./Workspace";
import { Findings } from "./Findings";
import { Readiness } from "../../Readiness";

import { Access } from "../access/Access";

export const router = createBrowserRouter([
  ...["/", "/login", "/accounts", "/audit", "/password", "/dictionary", "/engagements",
    "/components", "/files", "/workspace", "/monitor", "/composer", "/integrations", "/integrations/:source"].map(path=>({path, element:<Access/>})),
  {
  element: <Workspace/>,
  children: [
    {path:"/sample", element:<Findings/>},
    {path:base, element:<Directory mode="overview"/>},
    {path:base+"/assets", element:<Directory mode="assets"/>},
    {path:base+"/evidence", element:<Directory mode="evidence"/>},
    {path:list, element:<Findings/>},
    {path:list+"/:findingId", element:<Detail/>},
    {path:base+"/evidence/:evidenceId", element:<Detail/>},
    {path:"/readiness", element:<Readiness/>},
    {path:"*", element:<Missing/>},
  ],
}]);
