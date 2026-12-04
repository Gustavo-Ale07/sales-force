import { fireEvent, render, screen } from "@testing-library/react-native";
import type { CustomerRepository } from "../data/ports";
import { customer, pageOf } from "../test-doubles";
import { CustomerDetailScreen } from "./customer-detail-screen";
import { CustomersScreen } from "./customers-screen";

const repo: CustomerRepository = { list: async () => pageOf([]) };

describe("customer form entry points follow the released flags", () => {
  it("no 'Novo cliente' button while creation is not released", async () => {
    await render(<CustomersScreen customers={repo} onUnauthenticated={jest.fn()} />);
    await screen.findByText("Clientes");
    expect(screen.queryByLabelText("Novo cliente")).toBeNull();
  });

  it("'Novo cliente' appears when creation is released", async () => {
    await render(<CustomersScreen customers={repo} onUnauthenticated={jest.fn()} onCreate={jest.fn()} />);
    expect(await screen.findByLabelText("Novo cliente")).toBeTruthy();
  });

  it("no 'Editar cliente' button while edit is not released", async () => {
    await render(<CustomerDetailScreen customer={customer(10)} customers={repo} onBack={jest.fn()} onNewOrder={jest.fn()} />);
    expect(screen.queryByLabelText("Editar cliente")).toBeNull();
    expect(screen.queryByLabelText("Mais ações")).toBeNull();
  });

  it("'Editar cliente' appears when edit is released", async () => {
    const onEdit = jest.fn();
    await render(<CustomerDetailScreen customer={customer(10)} customers={repo} onBack={jest.fn()} onNewOrder={jest.fn()} onEdit={onEdit} />);
    expect(screen.queryByLabelText("Editar cliente")).toBeNull(); // not fixed on the screen: it is in the header menu
    await fireEvent.press(screen.getByLabelText("Mais ações"));
    await fireEvent.press(screen.getByLabelText("Editar cliente"));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("'Trocar vendedor' is in the header menu and only the permitted actions are listed; 'Novo pedido' stays fixed", async () => {
    const onChangeSeller = jest.fn();
    await render(<CustomerDetailScreen customer={customer(10)} customers={repo} onBack={jest.fn()} onNewOrder={jest.fn()} onChangeSeller={onChangeSeller} />);
    expect(screen.getByLabelText("Novo pedido")).toBeTruthy();
    expect(screen.queryByLabelText("Trocar vendedor")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Mais ações"));
    expect(screen.queryByLabelText("Editar cliente")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Trocar vendedor"));
    expect(onChangeSeller).toHaveBeenCalledTimes(1);
  });
});
