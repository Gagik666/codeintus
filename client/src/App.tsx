import { SocialChecker } from "./components/home/debugPanel/seo/SocialChecker";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Home } from "./pages/home/Home";
import store from "./redux/Store";
import { Provider } from "react-redux";

function App() {
  return (
    <Provider store={store}>
      <BrowserRouter>
        <Routes>
          <Route path="/social-preview" element={<SocialChecker />} />
          <Route path="/social-preview/standalone" element={<SocialChecker standalone />} />
          <Route path="/" element={<Home />} />
        </Routes>
      </BrowserRouter>
    </Provider>
  );
}

export default App;
