import { createBrowserRouter } from "react-router";
import { base, list } from "./sample";
import { Detail, Directory, Missing } from "./Records";
import { Workspace } from "./Workspace";
import { Findings } from "./Findings";
import { Readiness } from "../../Readiness";

export const router = createBrowserRouter([{
  element: <Workspace/>,
  children: [
    {path:"/", element:<Findings/>},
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
