import { createBrowserRouter, Navigate, useLocation } from "react-router";
import { base, list } from "./sample";
import { Detail, Directory, Missing } from "./Records";
import { Workspace } from "./Workspace";
import { Findings } from "./Findings";
import { Readiness } from "../../Readiness";

import { Access } from "../access/Access";

// Only the original synthetic engagement is redirected. Real assignments keep their original URLs.
function LegacySample(){
  const {pathname,search,hash}=useLocation();
  return <Navigate replace to={"/sample"+pathname+search+hash}/>;
}

export const router = createBrowserRouter([
  {path:"/engagements/142/*",element:<LegacySample/>},
  ...["/", "/login", "/accounts", "/training", "/scan-tools", "/api-explorer", "/audit", "/password", "/dictionary", "/knowledge", "/engagements",
    "/settings", "/components", "/storage", "/followups", "/findings", "/submissions", "/reports", "/assets", "/files", "/workspace", "/monitor", "/composer", "/integrations", "/integrations/:source"].map(path=>({path, element:<Access/>})),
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
